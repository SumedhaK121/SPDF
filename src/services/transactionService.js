/**
 * Daily Transaction Service
 * Manages saving and querying daily transactions with queue-based concurrency safety.
 */

import { appConfig } from '../config/appConfig.js';
import { apiConfig } from '../config/apiConfig.js';
import { formConfig } from '../config/formConfig.js';
import { storageService } from './storageService.js';
import { validateDailyTransaction } from '../utils/validation.js';
import { isToday, formatWebsiteDate, computeFlockAgeFromPlaceDate, normalizeToIsoDateKey } from '../utils/dateUtils.js';
import { parseSafeNumber } from '../utils/numberUtils.js';

// Async save queue to serialize rapid concurrent calls (prevents race conditions from double taps)
let saveQueuePromise = Promise.resolve();

export const transactionService = {
  /**
   * Retrieves mortality reasons from live API in API mode, or formConfig in demo mode.
   */
  async getMortalityReasons() {
    if (appConfig.DATA_MODE === 'api') {
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.get(apiConfig.ENDPOINTS.MORTALITY_REASONS);
      const raw = Array.isArray(response.data) ? response.data : [];
      return raw
        .map(item => ({
          id: item.mort_reason_id ?? item.mortReasonId,
          reason: String(item.reason ?? '').trim(),
        }))
        .filter(r => r.id !== 0 && r.reason && r.reason.toLowerCase() !== '--select--');
    }

    return formConfig.mortalityReasons.map(reason => ({ id: null, reason }));
  },
  /**
   * Retrieves all daily transactions from storage.
   */
  async getAllTransactions() {
    const txns = await storageService.getItem(appConfig.storageKeys.TRANSACTIONS);
    return Array.isArray(txns) ? txns : [];
  },

  /**
   * Retrieves daily transactions for a specific farm and batch.
   */
  async getTransactionsByBatch(farmId, batchNumber) {
    if (appConfig.DATA_MODE === 'api') {
      // TODO: Future API call: apiClient.get(`${apiConfig.ENDPOINTS.TRANSACTIONS}?farmId=${farmId}&batch=${batchNumber}`)
      throw new Error('API not configured. Switch DATA_MODE to "demo".');
    }

    const all = await this.getAllTransactions();
    return all.filter(
      tx => tx.farmId === farmId && (!batchNumber || tx.batchNumber === batchNumber)
    );
  },

  /**
   * Retrieves metrics from the most recent transaction prior to currentDate.
   */
  async getYesterdayMetrics(farmId, batchNumber, currentDate) {
    const farmTxns = await this.getTransactionsByBatch(farmId, batchNumber);
    // Find earlier transactions sorted newest first
    const earlier = farmTxns
      .filter(tx => tx.date < currentDate)
      .sort((a, b) => (a.date < b.date ? 1 : -1));

    if (earlier.length === 0) {
      return { yesterdayABW: '-', yesterdayMortality: '-' };
    }

    const last = earlier[0];
    return {
      yesterdayABW: last.averageBodyWeight ? `${last.averageBodyWeight} g` : '-',
      yesterdayMortality: last.todayTotalMortality !== undefined ? String(last.todayTotalMortality) : '-',
    };
  },

  /**
   * Saves a new Daily Transaction with queue protection and multi-layer validation.
   */
  async saveDailyTransaction(payload, context = {}) {
    if (appConfig.DATA_MODE === 'api') {
      // TODO: Future API call: apiClient.post(apiConfig.ENDPOINTS.TRANSACTIONS, payload)
      throw new Error('API not configured. Switch DATA_MODE to "demo".');
    }

    // Chain execution to save queue to serialize multiple submissions
    return new Promise((resolve, reject) => {
      saveQueuePromise = saveQueuePromise
        .then(async () => {
          try {
            const allTransactions = await this.getAllTransactions();

            // Layer 1: Today-Only Rule Enforcement (§6)
            if (!formConfig.ALLOW_BACKDATED_ENTRY && !isToday(payload.transactionDate)) {
              throw new Error(
                'Entries are allowed for today only. Backdated and future transactions are strictly blocked.'
              );
            }

            // Layer 2: One Transaction per Farm per Batch per Day (§6)
            const duplicate = allTransactions.find(
              tx =>
                tx.farmId === payload.farmId &&
                tx.date === payload.transactionDate &&
                (!payload.batchNumber || tx.batchNumber === payload.batchNumber)
            );

            if (duplicate) {
              throw new Error(formConfig.notes.alreadyEnteredNotice);
            }

            // Layer 3: Comprehensive form validation (§7)
            const validation = validateDailyTransaction(payload, {
              ...context,
              existingTransactions: allTransactions,
            });

            if (!validation.isValid) {
              const errorMsg = validation.summaryErrors.join('\n') || 'Validation failed. Please check inputs.';
              throw new Error(errorMsg);
            }

            // Calculate cumulative totals
            const farmTxns = allTransactions.filter(
              tx => tx.farmId === payload.farmId && (!payload.batchNumber || tx.batchNumber === payload.batchNumber)
            );
            const priorMortality = farmTxns.reduce((acc, t) => acc + parseSafeNumber(t.todayTotalMortality, 0), 0);
            const priorCulls = farmTxns.reduce((acc, t) => acc + parseSafeNumber(t.totalCulls, 0), 0);

            const todayMortality = validation.totalMortality;
            const todayCulls = validation.totalCulls;

            const newTxId = `TXN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

            const newTransaction = {
              id: newTxId,
              branchId: payload.branchId,
              branchName: payload.branchName,
              supervisorId: payload.supervisorId,
              supervisorEmployeeId: payload.supervisorEmployeeId,
              supervisorName: payload.supervisorName,
              farmId: payload.farmId,
              farmName: payload.farmName,
              farmCode: payload.farmCode,
              batchNumber: payload.batchNumber,
              date: payload.transactionDate,
              averageBodyWeight: parseSafeNumber(payload.averageBodyWeight, 0),
              totalCulls: todayCulls,
              todayTotalMortality: todayMortality,
              farmTotalMortality: priorMortality + todayMortality,
              farmTotalCulls: priorCulls + todayCulls,
              totalFeedConsumedToday: parseSafeNumber(payload.totalFeedConsumedToday, 0),
              totalFeederFeedToday: parseSafeNumber(payload.totalFeederFeedToday, 0),
              totalFeedSupply: parseSafeNumber(payload.totalFeedSupply, 0),
              totalFeedBalance: parseSafeNumber(payload.totalFeedBalance, 0),
              feedReceived: parseSafeNumber(payload.feedReceived, 0),
              feedIn: parseSafeNumber(payload.feedIn, 0),
              feedOut: parseSafeNumber(payload.feedOut, 0),
              mortalityReasons: payload.mortalityRows
                .filter(r => r.reason && parseSafeNumber(r.quantity, 0) > 0)
                .map(r => ({
                  reason: r.reason,
                  quantity: parseInt(String(r.quantity).trim(), 10),
                })),
              feedLines: payload.feedLines || [],
              isSampleData: false, // User saved transaction
              syncStatus: 'PENDING',
              savedAt: new Date().toISOString(),
              createdAt: new Date().toISOString(),
            };

            allTransactions.push(newTransaction);
            await storageService.setItem(appConfig.storageKeys.TRANSACTIONS, allTransactions);

            // Queue entry locally with timestamp for offline-first sync when connectivity is restored
            const pendingQueue = (await storageService.getItem(appConfig.storageKeys.PENDING_SYNC_QUEUE)) || [];
            pendingQueue.push({
              id: newTransaction.id,
              payload: newTransaction,
              savedAt: newTransaction.savedAt,
              syncStatus: 'PENDING',
            });
            await storageService.setItem(appConfig.storageKeys.PENDING_SYNC_QUEUE, pendingQueue);

            if (appConfig.DATA_MODE === 'api' && apiConfig.ENDPOINTS.SAVE_TRANSACTION) {
              await this.syncPendingTransactions();
            }

            resolve(newTransaction);
          } catch (err) {
            reject(err);
          }
        })
        .catch(err => {
          reject(err);
        });
    });
  },

  async getPendingSyncQueue() {
    const queue = await storageService.getItem(appConfig.storageKeys.PENDING_SYNC_QUEUE);
    return Array.isArray(queue) ? queue : [];
  },

  async syncPendingTransactions() {
    const queue = await this.getPendingSyncQueue();
    if (queue.length === 0 || !apiConfig.ENDPOINTS.SAVE_TRANSACTION) {
      return { synced: 0, remaining: queue.length };
    }

    const { apiClient } = await import('./apiClient.js');
    const remaining = [];
    let synced = 0;

    for (const item of queue) {
      try {
        await apiClient.post(apiConfig.ENDPOINTS.SAVE_TRANSACTION, item.payload);
        synced += 1;
      } catch (err) {
        remaining.push({ ...item, lastSyncError: err.message });
      }
    }

    await storageService.setItem(appConfig.storageKeys.PENDING_SYNC_QUEUE, remaining);
    return { synced, remaining: remaining.length };
  },

  /**
   * Fetches MortalityReason master list with 405 POST fallback + AsyncStorage cache.
   */
  async getLiveMortalityReasons() {
    const cacheKey = 'mortality_reasons';
    try {
      const { apiClient } = await import('./apiClient.js');
      let response;
      try {
        response = await apiClient.get(apiConfig.ENDPOINTS.MORTALITY_REASONS);
      } catch (err) {
        if (err?.response?.status === 405) {
          response = await apiClient.post(apiConfig.ENDPOINTS.MORTALITY_REASONS, null);
        } else {
          throw err;
        }
      }
      const raw = Array.isArray(response?.data) ? response.data : [];
      const reasons = raw
        .map(item => ({
          id: item.mort_reason_id !== undefined ? item.mort_reason_id : item.mortReasonId,
          reason: String(item.reason ?? '').trim(),
        }))
        .filter(r => r.id !== 0 && r.id !== '0' && r.reason && r.reason.toLowerCase() !== '--select--');

      if (reasons.length > 0) {
        await storageService.setCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey, reasons);
        return reasons;
      }
    } catch (err) {
      // Fallback to cached reasons cleanly
    }
    const cached = await storageService.getCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey);
    if (Array.isArray(cached) && cached.length > 0) return cached;
    return formConfig.mortalityReasons.map(reason => ({ id: null, reason }));
  },

  async getLiveSavedRecords() {
    const list = await storageService.getItem(appConfig.storageKeys.LIVE_SAVED_RECORDS);
    return Array.isArray(list) ? list : [];
  },

  /**
   * Prunes local SYNCED entries cancelled/deleted on the original Azure portal.
   * When Azure HeaderDetails returns transactionNextDate = D, any already-SYNCED local entry
   * for that farm/batch with dateKey >= D is no longer active on the server and must be cleared.
   */
  async reconcileLiveSavedRecordsWithHeader(farmId, batchId, serverNextDateKey) {
    if (!farmId || !serverNextDateKey) return 0;
    const saved = await this.getLiveSavedRecords();
    const queue = await this.getPendingSyncQueue();
    const pendingIds = new Set(queue.map(q => q.id));

    let removedCount = 0;
    const kept = saved.filter(r => {
      if (String(r.farmerId) !== String(farmId)) return true;
      if (batchId && r.batchId && String(r.batchId) !== String(batchId)) return true;
      if (pendingIds.has(r.id) || r.syncStatus === 'PENDING') return true;
      const recDateKey = normalizeToIsoDateKey(r.dateKey || r.date);
      if (recDateKey && recDateKey >= serverNextDateKey) {
        removedCount += 1;
        return false;
      }
      return true;
    });

    if (removedCount > 0) {
      await storageService.setItem(appConfig.storageKeys.LIVE_SAVED_RECORDS, kept);
      if (batchId) {
        await storageService.removeCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, `records_${farmId}_${batchId}`);
      }
    }
    return removedCount;
  },

  /**
   * Prunes local SYNCED entries absent from fresh live Azure BroilerRecords list.
   */
  async reconcileLiveSavedRecordsWithBroilerRecords(farmId, batchId, apiIsoDatesSet) {
    if (!farmId || !(apiIsoDatesSet instanceof Set)) return 0;
    const saved = await this.getLiveSavedRecords();
    const queue = await this.getPendingSyncQueue();
    const pendingIds = new Set(queue.map(q => q.id));

    let removedCount = 0;
    const kept = saved.filter(r => {
      if (String(r.farmerId) !== String(farmId)) return true;
      if (batchId && r.batchId && String(r.batchId) !== String(batchId)) return true;
      if (pendingIds.has(r.id) || r.syncStatus === 'PENDING') return true;
      const recDateKey = normalizeToIsoDateKey(r.dateKey || r.date);
      if (recDateKey && !apiIsoDatesSet.has(recDateKey)) {
        removedCount += 1;
        return false;
      }
      return true;
    });

    if (removedCount > 0) {
      await storageService.setItem(appConfig.storageKeys.LIVE_SAVED_RECORDS, kept);
    }
    return removedCount;
  },

  async isLiveEntrySavedForFarmDate(farmId, dateKey, { fromCache = false } = {}) {
    if (!farmId || !dateKey) return false;
    const queue = await this.getPendingSyncQueue();
    const hasPendingInQueue = queue.some(
      q =>
        String(q.farmId ?? q.farmerId ?? '') === String(farmId) &&
        String(q.transactionDate ?? '') === String(dateKey) &&
        (fromCache || !q.lastSyncError)
    );
    if (hasPendingInQueue) return true;

    // When live HeaderDetails was freshly fetched online (fromCache=false),
    // Azure's transactionNextDate is authoritative (if Admin cancelled an entry, Azure re-opens that date).
    if (!fromCache) return false;

    const saved = await this.getLiveSavedRecords();
    return saved.some(r => String(r.farmerId) === String(farmId) && String(r.dateKey) === String(dateKey));
  },

  /**
   * Builds exact Azure SaveDailyEntry CombinedDailyTransactionDto payload.
   */
  buildSaveDailyEntryPayload({
    headerDetails = {},
    farm = {},
    supervisor = {},
    branchId = 0,
    txDateKey = '',
    abw = 0,
    culls = 0,
    mort = 0,
    feedItems = [],
    feedInputs = {},
    mortRows = [],
    now = new Date(),
  }) {
    const pad2 = n => String(n).padStart(2, '0');
    const savedAt = now.toISOString();
    const curTimeStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}.${String(now.getMilliseconds()).padStart(3, '0')}0000`;

    const hdr = headerDetails || {};
    const resolvedSupId = Number(supervisor?.supId ?? hdr.supervisorId ?? 0);
    const resolvedUserId = Number(supervisor?.userId ?? 62);
    const resolvedFarmerId = Number(hdr.farmerId ?? farm?.farmerId ?? 0);
    const resolvedFarmId = Number(hdr.tblFarmId ?? farm?.farmId ?? farm?.id ?? 0);
    const resolvedBatchId = Number(hdr.batchId ?? farm?.batchId ?? 0);
    const resolvedBranchId = Number(branchId ?? 0);
    const chicksSupplyId = Number(hdr.chicksSupplyId ?? 0);

    const prevBirdBal = Number(hdr.birdBalance ?? 0);
    const newBirdBal = Math.max(0, prevBirdBal - mort - culls);
    const prevCumMort = Number(hdr.farmTotalMort ?? 0);
    const newCumMort = prevCumMort + mort;

    let totalFeedToday = 0;
    let totalFeederToday = 0;
    let totalFeedBalBags = 0;

    const feedsSummary = (feedItems || []).map((item, idx) => {
      const key = String(item.fd_line_item_id ?? item.item_id ?? idx);
      const entry = feedInputs[key] || {};
      const consumedVal = Math.max(0, parseFloat(entry.consumed || '0') || 0);
      const feederVal = Math.max(0, parseFloat(entry.feederFeed || '0') || 0);
      const baseBal = Number(item.feedBalance ?? 0);
      const remBal = Math.max(0, Number((baseBal - consumedVal).toFixed(3)));
      totalFeedToday += consumedVal;
      totalFeederToday += feederVal;
      totalFeedBalBags += remBal;
      return { item, consumedVal, feederVal, remBal };
    });

    totalFeedToday = Number(totalFeedToday.toFixed(3));
    const totFeedSupply = Number(hdr.totFeedSupply ?? hdr.totalFeedSupply ?? 0);
    const totFeedIn = Number(hdr.totFeedIn ?? 0);
    const totFeedOut = Number(hdr.totFeedOut ?? 0);
    const totFeedBalance =
      hdr.totFeedBal !== undefined && hdr.totFeedBal !== null
        ? Math.max(0, Number((Number(hdr.totFeedBal) - totalFeedToday).toFixed(3)))
        : Number(totalFeedBalBags.toFixed(3));

    const totWtKg = (abw / 1000) * newBirdBal;
    const dailyFcr = totWtKg > 0 ? Number(((totalFeedToday * 50) / totWtKg).toFixed(2)) : 0;

    const feedLines = feedsSummary
      .filter(({ consumedVal, feederVal }) => consumedVal > 0 || feederVal > 0)
      .map(({ item, consumedVal, feederVal, remBal }) => ({
        dailytransaction_header_id: 0,
        transction_date: txDateKey,
        farmer_id: resolvedFarmerId,
        fram_id: resolvedFarmId,
        farmer_batch_id: resolvedBatchId,
        feed_batch_id: 0,
        dispatch_line_id: 0,
        item_id: Number(item.fd_line_item_id ?? item.item_id ?? 0),
        item_uom: 0,
        feed_consumption: consumedVal,
        feeder_feed_qty: feederVal,
        tot_supply: Number(item.feedSupply ?? 0),
        feed_in: Number(item.receivedQty ?? 0),
        feed_out: Number(item.transferQty ?? 0),
        feed_balance: remBal,
        tot_consumption: Number(item.totalConsumption ?? 0) + consumedVal,
        rate_per_kg: 0,
        rate_per_bag: 0,
        atrr_1: 0,
        atrr_2: 0,
        atrr_3: 0,
        atrr_4: 0,
        atrr_5: 0,
        atrr_6: 0,
        atrr_7: 0,
        atrr_8: 0,
        atrr_9: 0,
        atrr_10: 0,
        branch_id: resolvedBranchId,
        module_id: 4138,
        created_by: resolvedUserId,
        updated_by: resolvedUserId,
        created_date: savedAt,
        updated_date: savedAt,
        attr1: 0,
        fin_year: now.getFullYear(),
        month: now.getMonth() + 1,
        cur_time: curTimeStr,
      }));

    const mortalityLines = (mortRows || [])
      .filter(r => (parseInt(r.quantity || '0', 10) || 0) > 0 && r.reasonId)
      .map(r => ({
        dailytransaction_header_id: 0,
        transaction_date: txDateKey,
        farmer_id: resolvedFarmerId,
        fram_id: resolvedFarmId,
        farmer_batch_id: resolvedBatchId,
        item_id: 0,
        mort_reason_id: Number(r.reasonId),
        mort_qty: parseInt(r.quantity || '0', 10),
        culls,
        created_by: resolvedUserId,
        updated_by: resolvedUserId,
        created_date: savedAt,
        updated_date: savedAt,
        fin_year: now.getFullYear(),
        month: now.getMonth() + 1,
        cur_time: curTimeStr,
      }));

    return {
      apiPayload: {
        header: {
          supervisor_id: resolvedSupId,
          transction_date: txDateKey,
          farmer_id: resolvedFarmerId,
          farm_id: resolvedFarmId,
          farmer_batch_id: resolvedBatchId,
          chicks_supply_id: chicksSupplyId,
          mortality: mort,
          culls_chicks: culls,
          bird_balance: newBirdBal,
          avg_weight: abw,
          daily_fcr: dailyFcr,
          tot_feed_Supply: totFeedSupply,
          tot_feed_in: totFeedIn,
          tot_feed_out: totFeedOut,
          tot_feed_balance: totFeedBalance,
          tot_feed_cons: totalFeedToday,
          tot_mort: newCumMort,
          cancle_farmId: 0,
          cancle_farmerBatchId: 0,
          cancle_farmerId: 0,
          cancle_transId: 0,
          mb_flock: 0,
          branch_id: resolvedBranchId,
          module_id: 4138,
          created_by: resolvedUserId,
          updated_by: resolvedUserId,
          location: '',
          created_date: savedAt,
          updated_date: savedAt,
          attr1: 0,
          fin_year: 8,
          month: now.getMonth() + 1,
          cur_time: curTimeStr,
        },
        feedLines,
        mortalityLines,
      },
      summary: {
        resolvedFarmId,
        resolvedFarmerId,
        resolvedBatchId,
        resolvedSupId,
        newBirdBal,
        newCumMort,
        totalFeedToday,
        totalFeederToday,
        totalFeedBalBags,
        totFeedIn,
        totFeedOut,
        feedsSummary,
      },
    };
  },

  /**
   * Offline-first save: persists record + timestamped queue item to AsyncStorage, then syncs to SaveDailyEntry.
   */
  async saveOrQueueLiveEntry(params) {
    const now = new Date();
    const savedAt = now.toISOString();
    const savedAtDisplay = now.toLocaleString();
    const txDateKey = params.txDateKey;

    const { apiPayload, summary } = this.buildSaveDailyEntryPayload({ ...params, now });
    const existingSaved = await this.getLiveSavedRecords();
    const farmRecs = existingSaved.filter(r => String(r.farmerId) === String(summary.resolvedFarmId));
    const lastRec = farmRecs.length > 0 ? farmRecs[0] : null;
    const nextAge = computeFlockAgeFromPlaceDate(
      params.headerDetails?.placeDate,
      txDateKey,
      lastRec ? Number(lastRec.age || 0) + 1 : 1
    );

    const recordId = `REC-${Date.now()}`;
    const newRecord = {
      id: recordId,
      farmerId: String(summary.resolvedFarmId),
      farmerName: params.farm?.farmName || params.farm?.farmerName || 'Farmer',
      branch: params.branchName || '',
      branchId: params.branchId ?? null,
      supervisor: params.supervisor?.name || '',
      supId: summary.resolvedSupId || null,
      batchId: summary.resolvedBatchId || null,
      headerFarmerId: summary.resolvedFarmerId || null,
      date: formatWebsiteDate(txDateKey),
      dateKey: txDateKey,
      age: nextAge,
      abw: params.abw,
      culls: params.culls,
      mort: params.mort,
      cumMort: summary.newCumMort,
      chicks: summary.newBirdBal,
      birdBal: `${summary.newBirdBal.toLocaleString()} birds`,
      feedToday: summary.totalFeedToday,
      feederToday: summary.totalFeederToday,
      feedReceived: 0,
      feedIn: summary.totFeedIn,
      feedOut: summary.totFeedOut,
      feedBal: `${summary.totalFeedBalBags.toLocaleString()} bags`,
      feeds: summary.feedsSummary.map(({ item, consumedVal, feederVal, remBal }, idx) => ({
        lineItemId: item.fd_line_item_id,
        name: item.item_name || `Feed ${idx + 1}`,
        supply: Number(item.feedSupply ?? 0),
        cumConsumed: Number(item.totalConsumption ?? 0),
        todayConsumed: consumedVal,
        feederFeed: feederVal,
        balance: `${remBal.toLocaleString()} bags`,
      })),
      mortReasons: (params.mortRows || []).map(r => ({
        reasonId: r.reasonId || null,
        reason: r.reason || '',
        qty: parseInt(r.quantity || '0', 10) || 0,
      })),
      savedAt,
      savedAtDisplay,
      syncStatus: 'PENDING',
      isUserSaved: true,
    };

    const filteredSaved = existingSaved.filter(
      r => !(String(r.farmerId) === String(summary.resolvedFarmId) && String(r.dateKey) === String(txDateKey) && r.syncStatus === 'SYNCED')
    );
    const nextSaved = [newRecord, ...filteredSaved];
    await storageService.setItem(appConfig.storageKeys.LIVE_SAVED_RECORDS, nextSaved);

    const queue = await this.getPendingSyncQueue();
    queue.push({
      id: recordId,
      farmId: summary.resolvedFarmId,
      farmerId: summary.resolvedFarmerId,
      batchId: summary.resolvedBatchId,
      transactionDate: txDateKey,
      savedAt,
      savedAtDisplay,
      syncAttempts: 0,
      apiPayload,
    });
    await storageService.setItem(appConfig.storageKeys.PENDING_SYNC_QUEUE, queue);

    const syncRes = await this.syncPendingLiveQueue();
    return {
      record: newRecord,
      synced: syncRes.synced > 0 && syncRes.remaining === 0,
      rejected: Boolean(syncRes.rejected && syncRes.synced === 0),
      headerId: syncRes.headerId || null,
      remaining: syncRes.remaining,
      lastError: syncRes.lastError || '',
      savedAtDisplay,
    };
  },

  /**
   * Pushes all queued live SaveDailyEntry payloads to Azure and updates AsyncStorage record badges.
   */
  async syncPendingLiveQueue() {
    const queue = await this.getPendingSyncQueue();
    if (queue.length === 0) {
      return { synced: 0, rejected: 0, remaining: 0, headerId: null, lastError: '' };
    }

    const { apiClient } = await import('./apiClient.js');
    const savedRecords = await this.getLiveSavedRecords();
    const remaining = [];
    let synced = 0;
    let rejected = 0;
    let lastHeaderId = null;
    let lastError = '';

    for (const item of queue) {
      try {
        const body = item.apiPayload || item.payload || item;
        const response = await apiClient.post(apiConfig.ENDPOINTS.SAVE_DAILY_ENTRY, body);
        const data = response?.data || {};
        const headerId = data.headerId ?? data.HeaderId ?? null;
        if (headerId !== null && headerId !== undefined) lastHeaderId = headerId;
        synced += 1;

        const matchIdx = savedRecords.findIndex(r => r.id === item.id);
        if (matchIdx >= 0) {
          savedRecords[matchIdx] = {
            ...savedRecords[matchIdx],
            syncStatus: 'SYNCED',
            syncedAt: new Date().toISOString(),
            serverHeaderId: headerId,
            serverMessage: data.message || data.Message || '',
          };
        }

        if (item.farmId) {
          await storageService.removeCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, `header_${item.farmId}`);
          if (item.batchId) {
            await storageService.removeCacheEntry(
              appConfig.storageKeys.OFFLINE_CACHE,
              `feeds_${item.farmId}_${item.batchId}`
            );
            await storageService.removeCacheEntry(
              appConfig.storageKeys.OFFLINE_CACHE,
              `records_${item.farmId}_${item.batchId}`
            );
          }
        }
      } catch (err) {
        const status = err?.response?.status;
        const msg =
          err?.response?.data?.message ||
          err?.response?.data?.Message ||
          (typeof err?.response?.data === 'string' ? err.response.data : '') ||
          err?.message ||
          'Network error';
        lastError = msg;
        if (status >= 400 && status < 500) {
          rejected += 1;
          // Drop HTTP 4xx server-rejected payload from savedRecords & retry queue so Save isn't trapped
          const idx = savedRecords.findIndex(r => r.id === item.id);
          if (idx >= 0) savedRecords.splice(idx, 1);
        } else {
          remaining.push({
            ...item,
            syncAttempts: (item.syncAttempts || 0) + 1,
            lastSyncError: msg,
          });
        }
      }
    }

    await storageService.setItem(appConfig.storageKeys.LIVE_SAVED_RECORDS, savedRecords);
    await storageService.setItem(appConfig.storageKeys.PENDING_SYNC_QUEUE, remaining);
    return { synced, rejected, remaining: remaining.length, headerId: lastHeaderId, lastError };
  },
};

export default transactionService;
