/**
 * Session Context
 * Central state management for:
 * - Current Auth User session
 * - Persistent active hierarchy: Branch -> Supervisor -> Farm -> Batch
 * - Survives navigation between Daily Transaction and Broiler Record
 * - Persists to AsyncStorage across app closures
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { AppState } from 'react-native';
import { storageService } from '../services/storageService';
import { authService } from '../services/authService';
import { farmService } from '../services/farmService';
import { transactionService } from '../services/transactionService';
import { appConfig } from '../config/appConfig';
import { demoDataService } from '../services/demoDataService';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [activeBranch, setActiveBranch] = useState(null);
  const [activeSupervisor, setActiveSupervisor] = useState(null);
  const [activeFarm, setActiveFarm] = useState(null);
  const [activeBatch, setActiveBatch] = useState(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [lastPendingAt, setLastPendingAt] = useState('');
  const [isSyncing, setIsSyncing] = useState(false);
  const [isInitializing, setIsInitializing] = useState(true);

  const refreshQueueStatus = useCallback(async () => {
    try {
      const queue = await transactionService.getPendingSyncQueue();
      setPendingSyncCount(queue.length);
      const latest = queue.length > 0 ? queue[queue.length - 1] : null;
      setLastPendingAt(latest?.savedAtDisplay || '');
    } catch (e) {
      // Ignore
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (isSyncing) return { synced: 0, remaining: pendingSyncCount };
    try {
      setIsSyncing(true);
      const res = await transactionService.syncPendingLiveQueue();
      await refreshQueueStatus();
      return res;
    } catch (err) {
      return { synced: 0, remaining: pendingSyncCount, lastError: err?.message || 'Sync error' };
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing, pendingSyncCount, refreshQueueStatus]);

  // Restore stored session on mount
  useEffect(() => {
    async function initSession() {
      try {
        if (!appConfig.USE_LIVE_MOBILE_API) {
          await demoDataService.initializeDemoDataIfNeeded();
        }
        const storedUser = await authService.getCurrentSession();
        if (storedUser) {
          setCurrentUser(storedUser);
        }

        const storedSelection = await storageService.getItem(appConfig.storageKeys.ACTIVE_SELECTION);
        if (storedSelection) {
          if (storedSelection.branch) setActiveBranch(storedSelection.branch);
          if (storedSelection.supervisor) setActiveSupervisor(storedSelection.supervisor);
          if (storedSelection.farm) setActiveFarm(storedSelection.farm);
          if (storedSelection.batch) setActiveBatch(storedSelection.batch);
        }
        await refreshQueueStatus();
      } catch (err) {
        console.warn('[SessionContext] Error restoring session:', err);
      } finally {
        setIsInitializing(false);
      }
    }

    initSession();
  }, [refreshQueueStatus]);

  // Auto-sync queued offline entries when app returns to foreground or on periodic timer
  useEffect(() => {
    if (pendingSyncCount <= 0) return undefined;
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        syncNow();
      }
    });
    const timer = setInterval(() => {
      syncNow();
    }, 20000);
    return () => {
      sub.remove();
      clearInterval(timer);
    };
  }, [pendingSyncCount, syncNow]);

  // Sync active selection changes to storage
  const persistSelection = async (branch, supervisor, farm, batch) => {
    try {
      await storageService.setItem(appConfig.storageKeys.ACTIVE_SELECTION, {
        branch,
        supervisor,
        farm,
        batch,
      });
    } catch (e) {
      console.warn('[SessionContext] Could not persist active selection', e);
    }
  };

  const handleSelectBranch = (branch, supervisorOverride = null) => {
    setActiveBranch(branch);
    const nextSup = supervisorOverride || activeSupervisor || (currentUser
      ? {
          id: currentUser.id,
          userId: currentUser.userId,
          supId: currentUser.supId,
          employeeId: currentUser.employeeId,
          name: currentUser.name || currentUser.displayName,
        }
      : null);
    setActiveSupervisor(nextSup);
    setActiveFarm(null);
    setActiveBatch(null);
    persistSelection(branch, nextSup, null, null);
  };

  const handleSelectSupervisor = (supervisor) => {
    setActiveSupervisor(supervisor);
    setActiveFarm(null);
    setActiveBatch(null);
    persistSelection(activeBranch, supervisor, null, null);
  };

  const handleSelectFarm = async (farm) => {
    setActiveFarm(farm);
    if (!farm) {
      setActiveBatch(null);
      persistSelection(activeBranch, activeSupervisor, null, null);
      return;
    }
    if (appConfig.USE_LIVE_MOBILE_API) {
      const batch = farm.batchId ? { batchNumber: farm.batchId, id: farm.batchId } : null;
      setActiveBatch(batch);
      persistSelection(activeBranch, activeSupervisor, farm, batch);
      return;
    }
    const batch = await farmService.getActiveBatchForFarm(farm.id);
    setActiveBatch(batch);
    persistSelection(activeBranch, activeSupervisor, farm, batch);
  };

  const handleUpdateActiveBatch = (batch) => {
    setActiveBatch(batch);
    persistSelection(activeBranch, activeSupervisor, activeFarm, batch);
  };

  const handleLogin = (user) => {
    setCurrentUser(user);
    const sup = user
      ? {
          id: user.id,
          userId: user.userId,
          supId: user.supId,
          employeeId: user.employeeId,
          name: user.name || user.displayName,
        }
      : null;
    setActiveSupervisor(sup);
    persistSelection(null, sup, null, null);
  };

  const handleLogout = async () => {
    await authService.logout();
    setCurrentUser(null);
    setActiveBranch(null);
    setActiveSupervisor(null);
    setActiveFarm(null);
    setActiveBatch(null);
  };

  return (
    <SessionContext.Provider
      value={{
        isInitializing,
        currentUser,
        activeBranch,
        activeSupervisor,
        activeFarm,
        activeBatch,
        pendingSyncCount,
        lastPendingAt,
        isSyncing,
        refreshQueueStatus,
        syncNow,
        selectBranch: handleSelectBranch,
        selectSupervisor: handleSelectSupervisor,
        selectFarm: handleSelectFarm,
        updateActiveBatch: handleUpdateActiveBatch,
        login: handleLogin,
        logout: handleLogout,
      }}
    >
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) {
    throw new Error('useSession must be used within a SessionProvider');
  }
  return ctx;
}

export default SessionContext;
