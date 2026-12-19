/**
 * Feed Service
 * Manages feed ledgers for batches and farms.
 */

import { appConfig } from '../config/appConfig.js';
import { apiConfig } from '../config/apiConfig.js';
import { storageService } from './storageService.js';
import { createDemoFeedLedger } from '../data/mockFeedLedger.js';

export const feedService = {
  async getLiveFarmTotalFeeds({ farmId, farmerId, farmBatch, transactionDate }) {
    const cacheKey = `feeds_${farmId}_${farmBatch}`;
    try {
      const { apiClient } = await import('./apiClient.js');
      const payload = {
        farmId: Number(farmId),
        farmerId: Number(farmerId),
        farmBatch: Number(farmBatch),
        transactionDate,
      };
      let response;
      try {
        response = await apiClient.post(apiConfig.ENDPOINTS.FEED_TOTALS, payload);
      } catch (err) {
        if (err?.response?.status === 405) {
          response = await apiClient.get(apiConfig.ENDPOINTS.FEED_TOTALS, { params: payload });
        } else {
          throw err;
        }
      }
      const data = response?.data;
      const items = Array.isArray(data?.items) ? data.items : (Array.isArray(data) ? data : []);
      await storageService.setCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey, items);
      return {
        items,
        transactionNextDate: data?.transactionNextDate || transactionDate,
        fromCache: false,
      };
    } catch (err) {
      const cached = await storageService.getCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey);
      if (Array.isArray(cached)) {
        return { items: cached, transactionNextDate: transactionDate, fromCache: true };
      }
      return { items: [], transactionNextDate: transactionDate, fromCache: false, error: err?.message || 'Offline' };
    }
  },

  async getFarmTotalFeeds({ farmId, farmerId, farmBatch, transactionDate }) {
    if (appConfig.DATA_MODE === 'api') {
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.post(apiConfig.ENDPOINTS.FEED_TOTALS, {
        farmId: Number(farmId),
        farmerId: Number(farmerId),
        farmBatch: Number(farmBatch),
        transactionDate,
      });
      return response.data;
    }
    return { transactionNextDate: transactionDate, items: [] };
  },

  async getFeedLedger(batch) {
    if (appConfig.DATA_MODE === 'api') {
      // TODO: Future API call: apiClient.get(`${apiConfig.ENDPOINTS.FEED_LEDGER}?batchId=${batch.id}`)
      throw new Error('API not configured. Switch DATA_MODE to "demo".');
    }

    if (!batch) return [];

    const allLedgers = (await storageService.getItem(appConfig.storageKeys.FEED_LEDGER)) || {};
    if (allLedgers[batch.id]) {
      return allLedgers[batch.id];
    }

    // Default seeded feed ledger with receipts + tomorrow's late feed entry
    const initialLedger = createDemoFeedLedger(batch);
    allLedgers[batch.id] = initialLedger;
    await storageService.setItem(appConfig.storageKeys.FEED_LEDGER, allLedgers);

    return initialLedger;
  },

  async addFeedLedgerEntry(batchId, entry) {
    const allLedgers = (await storageService.getItem(appConfig.storageKeys.FEED_LEDGER)) || {};
    const ledger = allLedgers[batchId] || [];
    ledger.push(entry);
    allLedgers[batchId] = ledger;
    await storageService.setItem(appConfig.storageKeys.FEED_LEDGER, allLedgers);
    return entry;
  },
};

export default feedService;
