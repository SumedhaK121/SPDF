/**
 * Authentication Service
 *
 * In Demo Mode: Validates credentials against appConfig.demoAuth and stores session in storageService.
 * In API Mode: Throws "API not configured" with TODO for Axios endpoint.
 */

import { appConfig } from '../config/appConfig.js';
import { apiConfig } from '../config/apiConfig.js';
import { storageService } from './storageService.js';

export const authService = {
  /**
   * Authenticates directly against the live SPBF Azure backend (/Login/LoginUser).
   */
  async loginLive(username, password) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '').trim();

    if (!cleanUser || !cleanPass) {
      throw new Error('Please enter both Username / Emp ID and Password.');
    }

    const { apiClient } = await import('./apiClient.js');
    let response;
    try {
      response = await apiClient.post(apiConfig.ENDPOINTS.LOGIN, {
        username: cleanUser,
        password: cleanPass,
      });
    } catch (err) {
      const status = err?.response?.status;
      const serverData = err?.response?.data;
      if (status === 400 || status === 401) {
        throw new Error(
          (serverData && (serverData.message || serverData.title)) ||
            'Invalid username or password. Please check your credentials and try again.'
        );
      }
      throw new Error(
        (serverData && (serverData.message || serverData.title)) ||
          'Unable to reach the login server. Please check your internet connection.'
      );
    }

    const data = response?.data;
    if (!data || (!data.userId && !data.userName)) {
      throw new Error('Invalid response received from login server.');
    }

    const rawBranches = Array.isArray(data.branches) ? data.branches : [];
    const branches = rawBranches
      .map(b => ({
        id: b?.branchId !== undefined && b?.branchId !== null ? b.branchId : null,
        branchId: b?.branchId !== undefined && b?.branchId !== null ? b.branchId : null,
        name: String(b?.branchName ?? '').trim(),
        branchName: String(b?.branchName ?? '').trim(),
      }))
      .filter(b => b.name);

    if (branches.length === 0) {
      throw new Error('No branches are assigned to this supervisor account.');
    }

    const resolvedSupId = data.supId !== undefined && data.supId !== null ? data.supId : data.userId;
    const empCode = data.userName || String(data.userId || cleanUser);
    const sessionUser = {
      id: empCode,
      userId: data.userId,
      supId: resolvedSupId,
      username: empCode,
      employeeId: empCode,
      emp: empCode,
      name: String(data.supName || data.userName || cleanUser).trim(),
      displayName: String(data.supName || data.userName || cleanUser).trim(),
      branches,
      role: 'Supervisor',
      isDemoSession: false,
      loginTimestamp: new Date().toISOString(),
    };

    await storageService.setItem(appConfig.storageKeys.AUTH_SESSION, sessionUser);
    return sessionUser;
  },

  async login(username, password) {
    const cleanUser = String(username || '').trim();
    const cleanPass = String(password || '').trim();

    if (!cleanUser || !cleanPass) {
      throw new Error('Username and Password are required.');
    }

    if (appConfig.DATA_MODE === 'api') {
      return this.loginLive(cleanUser, cleanPass);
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
