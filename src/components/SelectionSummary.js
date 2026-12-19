/**
 * SelectionSummary Banner Component
 * Displays the persistent active hierarchy:
 * Branch › Supervisor › Farm › Batch
 *
 * Clickable badges allow quick navigation/switching if needed.
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { colors, typography, spacing } from '../theme';
import { Ionicons } from '@expo/vector-icons';
import { useSession } from '../context/SessionContext';

export default function SelectionSummary({ style }) {
  const {
    activeBranch,
    activeSupervisor,
    activeFarm,
    pendingSyncCount,
    lastPendingAt,
    isSyncing,
    syncNow,
  } = useSession();

  if (!activeBranch) return null;

  return (
    <View style={[styles.container, style]}>
      <View style={styles.breadcrumbRow}>
        {/* Read-only Branch label — switching requires Logout & re-login */}
        <Text style={styles.crumbStatic} numberOfLines={1}>
          Branch: {activeBranch.name}
        </Text>

        <Ionicons name="chevron-forward" size={12} color={colors.textSecondary} style={styles.separator} />

        <Text style={styles.crumbStatic} numberOfLines={1}>
          Supervisor: {activeSupervisor ? activeSupervisor.name : 'Supervisor'}
        </Text>

        <Ionicons name="chevron-forward" size={12} color={colors.textSecondary} style={styles.separator} />

        <Text style={styles.crumbTextActive} numberOfLines={1}>
          {activeFarm ? `Farmer: ${activeFarm.farmerName || activeFarm.farmName}` : 'Select Farmer'}
        </Text>
      </View>

      {pendingSyncCount > 0 ? (
        <View style={styles.syncRow}>
          <View style={styles.pendingPill}>
            <Text style={styles.pendingText}>
              {isSyncing
                ? `Syncing ${pendingSyncCount}...`
                : `Pending Sync: ${pendingSyncCount}${lastPendingAt ? ` • ${lastPendingAt}` : ''}`}
            </Text>
          </View>
          {!isSyncing ? (
            <TouchableOpacity activeOpacity={0.75} onPress={() => syncNow()} style={styles.syncNowBtn}>
              <Text style={styles.syncNowText}>Sync Now</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#EEF3F4',
    paddingVertical: spacing.xs + 2,
    paddingHorizontal: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.panelBorder,
  },
  breadcrumbRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  crumbStatic: {
    fontSize: typography.fontSize.tiny + 1,
    color: colors.link,
    fontWeight: typography.fontWeight.bold,
  },
  separator: {
    marginHorizontal: 3,
  },
  crumbTextActive: {
    fontSize: typography.fontSize.tiny + 1,
    color: colors.sectionHeaderText,
    fontWeight: typography.fontWeight.bold,
    maxWidth: 180,
  },
  syncRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 6,
  },
  pendingPill: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  pendingText: {
    fontSize: typography.fontSize.tiny,
    color: '#78350F',
    fontWeight: typography.fontWeight.bold,
  },
  syncNowBtn: {
    backgroundColor: '#34AADC',
    borderRadius: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  syncNowText: {
    fontSize: typography.fontSize.tiny,
    color: '#FFFFFF',
    fontWeight: typography.fontWeight.bold,
  },
});
