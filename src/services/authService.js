/**
 * Authentication Service
 *
 * In Demo Mode: Validates credentials against appConfig.demoAuth and stores session in storageService.
 * In API Mode: Throws "API not configured" with TODO for Axios endpoint.
 */

import { appConfig } from '../config/appConfig';
import { apiConfig } from '../config/apiConfig';
import { apiClient } from './apiClient';
import { storageService } from './storageService';

export const authService = {
  async login(username, password) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '').trim();

    if (!cleanUser || !cleanPass) {
      throw new Error('Username and Password are required.');
    }

    if (appConfig.DATA_MODE === 'api') {
      const response = await apiClient.post(apiConfig.ENDPOINTS.LOGIN, {
        username: cleanUser,
        password: cleanPass,
      });
      const data = response.data;
      if (!data || (!data.userId && !data.userName)) {
        throw new Error('Invalid response received from login server.');
      }
      const branches = Array.isArray(data.branches)
        ? data.branches.map(b => ({
            branchId: b.branchId,
            branchName: b.branchName,
          }))
        : [];
      const sessionUser = {
        userId: data.userId,
        supId: data.supId !== undefined && data.supId !== null ? data.supId : data.userId,
        username: data.userName || cleanUser,
        employeeId: data.userName || String(data.userId || cleanUser),
        displayName: data.supName || data.userName || cleanUser,
        branches,
        role: 'Supervisor',
        isDemoSession: false,
        loginTimestamp: new Date().toISOString(),
      };
      await storageService.setItem(appConfig.storageKeys.AUTH_SESSION, sessionUser);
      return sessionUser;
    }

    // Simulate realistic network delay for demo
    await new Promise(res => setTimeout(res, 400));

    const { demoAuth } = appConfig;
    const isUserMatch =
      cleanUser.toLowerCase() === demoAuth.username.toLowerCase() ||
      cleanUser.toLowerCase() === demoAuth.alternateUsername.toLowerCase();
    const isPassMatch = cleanPass === demoAuth.password;

    if (!isUserMatch || !isPassMatch) {
      throw new Error('Invalid credentials. Use demo / Demo@123 for demo access.');
    }

    const sessionUser = {
      username: cleanUser,
      employeeId: cleanUser.toUpperCase() === 'E1870' ? 'E1870' : 'E1870',
      displayName: 'Demo Supervisor (E1870)',
      role: 'Supervisor',
      isDemoSession: true,
      loginTimestamp: new Date().toISOString(),
    };

    await storageService.setItem(appConfig.storageKeys.AUTH_SESSION, sessionUser);
    return sessionUser;
  },

  async getCurrentSession() {
    return await storageService.getItem(appConfig.storageKeys.AUTH_SESSION);
  },

  async logout() {
    await storageService.removeItem(appConfig.storageKeys.AUTH_SESSION);
    await storageService.removeItem(appConfig.storageKeys.ACTIVE_SELECTION);
    return true;
  },
};

export default authService;
