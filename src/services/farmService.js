/**
 * Farm Service
 * Strictly retrieves farms belonging to a supervisor.
 * Manages active batch for each farm.
 */

import farmsData from '../data/generated/farms.json' with { type: 'json' };
import { appConfig } from '../config/appConfig.js';
import { apiConfig } from '../config/apiConfig.js';
import { storageService } from './storageService.js';
import { createDemoBatchForFarm } from '../data/mockBatches.js';

export const farmService = {
  async getLiveFarms(branchId, supId) {
    if (branchId === null || branchId === undefined || !supId) {
      return { farms: [], fromCache: false };
    }
    const cacheKey = `farms_${branchId}_${supId}`;
    try {
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.get(apiConfig.ENDPOINTS.FARMS, {
        params: { branchId, supId },
      });
      const raw = Array.isArray(response.data) ? response.data : [];
      const farms = raw
        .map(item => ({
          id: String(item.farm_Id ?? item.farmId),
          farmId: item.farm_Id ?? item.farmId,
          farmName: String(item.farm_Name ?? item.farmName ?? '').trim(),
          farmerName: String(item.farm_Name ?? item.farmName ?? '').trim(),
          branchId,
          supervisorId: supId,
        }))
        .filter(f => f.farmId !== 0 && f.farmName && f.farmName.toLowerCase() !== '--select--');

      await storageService.setCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey, farms);
      return { farms, fromCache: false };
    } catch (err) {
      const cached = await storageService.getCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey);
      if (Array.isArray(cached) && cached.length > 0) {
        return { farms: cached, fromCache: true };
      }
      return { farms: [], fromCache: false, error: err?.message || 'Offline' };
    }
  },

  async getLiveHeaderDetails(farmId) {
    if (!farmId) return { header: null, noBatch: true, fromCache: false };
    const cacheKey = `header_${farmId}`;
    try {
      const { apiClient } = await import('./apiClient.js');
      let response;
      try {
        response = await apiClient.get(`${apiConfig.ENDPOINTS.HEADER_DETAILS}/${encodeURIComponent(farmId)}`);
      } catch (err) {
        if (err?.response?.status === 405) {
          response = await apiClient.post(`${apiConfig.ENDPOINTS.HEADER_DETAILS}/${encodeURIComponent(farmId)}`, {
            farmid: Number(farmId),
          });
        } else if (err?.response?.status === 404 || err?.response?.status === 204) {
          return { header: null, noBatch: true, fromCache: false };
        } else {
          throw err;
        }
      }
      const data = response?.data || null;
      if (!data) return { header: null, noBatch: true, fromCache: false };
      await storageService.setCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey, data);
      return { header: data, noBatch: false, fromCache: false };
    } catch (err) {
      const cached = await storageService.getCacheEntry(appConfig.storageKeys.OFFLINE_CACHE, cacheKey);
      if (cached) {
        return { header: cached, noBatch: false, fromCache: true };
      }
      return { header: null, noBatch: false, fromCache: false, error: err?.message || 'Offline' };
    }
  },

  async getFarmsBySupervisor(supervisorId, query = '', branchId = null) {
    if (appConfig.DATA_MODE === 'api') {
      if (!supervisorId || branchId === null || branchId === undefined) return [];
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.get(apiConfig.ENDPOINTS.FARMS, {
        params: { branchId, supId: supervisorId },
      });
      const raw = Array.isArray(response.data) ? response.data : [];
      let farms = raw
        .map(item => ({
          id: String(item.farm_Id ?? item.farmId),
          farmId: item.farm_Id ?? item.farmId,
          farmName: String(item.farm_Name ?? item.farmName ?? '').trim(),
          farmerName: String(item.farm_Name ?? item.farmName ?? '').trim(),
          branchId,
          supervisorId,
        }))
        .filter(f => f.farmId !== 0 && f.farmName && f.farmName.toLowerCase() !== '--select--');

      if (query && query.trim()) {
        const q = query.trim().toLowerCase();
        farms = farms.filter(f => f.farmName.toLowerCase().includes(q));
      }
      return farms;
    }

    if (!supervisorId) return [];

    let farms = (Array.isArray(farmsData) ? farmsData : []).filter(
      f => f.supervisorId === supervisorId
    );

    if (query && query.trim()) {
      const q = query.trim().toLowerCase();
      farms = farms.filter(
        f =>
          f.farmName.toLowerCase().includes(q) ||
          f.farmerName.toLowerCase().includes(q) ||
          (f.farmCode && f.farmCode.toLowerCase().includes(q)) ||
          (f.village && f.village.toLowerCase().includes(q))
      );
    }

    return farms;
  },

  async getFarmById(farmId) {
    const all = Array.isArray(farmsData) ? farmsData : [];
    return all.find(f => f.id === farmId) || null;
  },

  async getFarmHeaderDetails(farmId) {
    if (appConfig.DATA_MODE === 'api') {
      const { apiClient } = await import('./apiClient.js');
      const response = await apiClient.get(`${apiConfig.ENDPOINTS.HEADER_DETAILS}/${farmId}`);
      return response.data;
    }
    return null;
  },

  /**
   * Retrieves or creates the active demo batch for a farm.
   */
  async getActiveBatchForFarm(farmId) {
    if (appConfig.DATA_MODE === 'api') {
      // TODO: Future API call: apiClient.get(`${apiConfig.ENDPOINTS.BATCHES}/active?farmId=${farmId}`)
      throw new Error('API not configured. Switch DATA_MODE to "demo".');
    }

    const farm = await this.getFarmById(farmId);
    if (!farm) return null;

    // Check if custom batch is stored in AsyncStorage
    const storedBatches = (await storageService.getItem(appConfig.storageKeys.BATCHES)) || {};
    if (storedBatches[farmId]) {
      return storedBatches[farmId];
    }

    // Default: generate demo batch anchored 20 days prior
    const defaultBatch = createDemoBatchForFarm(farm);
    storedBatches[farmId] = defaultBatch;
    await storageService.setItem(appConfig.storageKeys.BATCHES, storedBatches);

    return defaultBatch;
  },
};

export default farmService;
