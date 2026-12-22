/**
 * Broiler Record Service
 * Single Source of Truth: Reconstructs broiler record history directly from saved transactions.
 */

import { farmService } from './farmService.js';
import { transactionService } from './transactionService.js';
import { buildBroilerRecords } from '../utils/recordBuilder.js';
import { normalizeToIsoDateKey } from '../utils/dateUtils.js';
import { appConfig } from '../config/appConfig.js';
import { apiConfig } from '../config/apiConfig.js';

import { storageService } from './storageService.js';

export const broilerRecordService = {
  /**
   * Fetches live BroilerRecords with GET -> POST (405 fallback) + AsyncStorage offline cache.
   */
  async getLiveBroilerRecords(farmId, batchId) {
    if (!farmId || !batchId) return { records: [], fromCache: false };
    const cacheKey = `records_${farmId}_${batchId}`;
    try {
      const { apiClient } = await import('./apiClient.js');
      let response;
      try {
        response = await apiClient.get(apiConfig.ENDPOINTS.BROILER_RECORDS, {
          params: { FarmId: farmId, FarmBatchId: batchId },
        });
      } catch (err) {
        if (err?.response?.status === 405) {
          response = await apiClient.post(apiConfig.ENDPOINTS.BROILER_RECORDS, {
            farmId: Number(farmId),
            farmBatch: Number(batchId),
          });
        } else {
          throw err;
        }
      }
      const rawRows = Array.isArray(response?.data)
        ? response.data
        : (Array.isArray(response?.data?.items) ? response.data.items : []);
      const records = rawRows.map((row, idx) => ({
        id: `API-${idx}`,
        date: row.date || '-',
        age: row.age ?? idx + 1,
        chicks: row.chicks ?? 0,
        soldBirds: row.soldBirds ?? 0,
        culls: row.culls ?? 0,
        mortality: row.mort ?? row.mortality ?? 0,
        cumMort: row.cumMort ?? 0,
        feedUsed: Number(row.feedUsed ?? 0).toFixed(2),
        feederFeed: Number(row.feederFeed ?? 0).toFixed(2),
        actualWeight: Number(row.actualWeight ?? 0).toFixed(2),
        feedReceived: Number(row.feedReceived ?? 0).toFixed(2),
        feedIn: Number(row.feedIn ?? 0).toFixed(2),
        feedOut: Number(row.feedOut ?? 0).toFixed(2),
        feedBalance: row.feedBalance !== undefined && row.feedBalance !== null ? String(row.feedBalance) : '0',
        isUserSaved: false,
        isSampleData: false,
      }));
      await storageService.setCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey, records);
      const apiIsoDates = new Set(
        records
          .map(r => normalizeToIsoDateKey(r.date))
          .filter(Boolean)
      );
      await transactionService.reconcileLiveSavedRecordsWithBroilerRecords(farmId, batchId, apiIsoDates);
      return { records, fromCache: false };
    } catch (err) {
      const cached = await storageService.getCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey);
      if (Array.isArray(cached)) {
        return { records: cached, fromCache: true };
      }
      return { records: [], fromCache: false, error: err?.message || 'Offline' };
    }
  },

  /**
   * Rebuilds and retrieves broiler records for a farm and batch.
   */
  async getBroilerRecords(farmId, batchNumber, filter = {}) {
    if (appConfig.DATA_MODE === 'api') {
      if (!farmId || !batchNumber) return [];
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.get(apiConfig.ENDPOINTS.BROILER_RECORDS, {
        params: { FarmId: farmId, FarmBatchId: batchNumber },
      });
      return Array.isArray(response.data) ? response.data : [];
    }

    if (!farmId) return [];

    const batch = await farmService.getActiveBatchForFarm(farmId);
    if (!batch) return [];

    const effectiveBatchNumber = batchNumber || batch.batchNumber;
    const transactions = await transactionService.getTransactionsByBatch(farmId, effectiveBatchNumber);

    let records = buildBroilerRecords(batch, transactions);

    // Apply optional date-range filter (From / To)
    if (filter.fromDate) {
      records = records.filter(r => r.date >= filter.fromDate);
    }
    if (filter.toDate) {
      records = records.filter(r => r.date <= filter.toDate);
    }

    return records;
  },

  /**
   * Retrieves single record details by id.
   */
  async getBroilerRecordDetails(recordId, farmId, batchNumber) {
    const records = await this.getBroilerRecords(farmId, batchNumber);
    return records.find(r => r.id === recordId || r.transactionId === recordId) || null;
  },
};

export default broilerRecordService;
