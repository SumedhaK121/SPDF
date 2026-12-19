/**
 * FeedSection Component
 * Displays feed consumption metrics as adapted mobile cards:
 * - One card per feed type (Pre-Starter, Starter, Finisher)
 * - Cyan blue border (#34AADC)
 * - Read-only fields (grey) vs Editable fields (cream)
 * - Red note at bottom
 * - Orange hint when future-dated feed was excluded
 */

import React from 'react';
import { View, Text, StyleSheet, TextInput } from 'react-native';
import { colors, typography, layout, spacing } from '../theme';
import { formConfig } from '../config/formConfig';
import { Ionicons } from '@expo/vector-icons';

export default function FeedSection({
  feedCards = [],
  inputs = {},
  onChangeInput,
  hasExcludedLateFeed = false,
  excludedLateFeedKg = 0,
  emptyMessage = '',
}) {
  return (
    <View style={styles.container}>
      {/* Section Header */}
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionHeaderText}>Feed Consumption</Text>
      </View>

      <View style={styles.contentBody}>
        {feedCards.length === 0 && emptyMessage ? (
          <View style={styles.neutralInfoBox}>
            <Text style={styles.neutralInfoText}>{emptyMessage}</Text>
          </View>
        ) : null}

        {feedCards.map((card, idx) => {
          const typeId = String(card.feedTypeId ?? idx);
          const baseBalance = Number(card.baseBalance ?? card.feedBalance ?? 0);
          const isFeedEditable = baseBalance > 0;
          const currentConsumed = isFeedEditable ? (inputs[typeId]?.consumed ?? '') : '0';
          const currentFeeder = isFeedEditable ? (inputs[typeId]?.feederFeed ?? '') : '0';
          const enteredNum = parseFloat(currentConsumed || '0') || 0;
          const liveBalance = Math.max(0, Number((baseBalance - enteredNum).toFixed(3)));
          const isOverBalance = isFeedEditable && enteredNum > baseBalance;
          const isNegative = isFeedEditable && enteredNum < 0;
          const fieldError = isNegative
            ? 'Feed Consumed cannot be negative.'
            : isOverBalance
            ? `Must be <= Feed Balance (${baseBalance.toLocaleString()} bags).`
            : '';

          return (
            <View
              key={typeId || idx}
              style={[
                styles.feedCard,
                !isFeedEditable && styles.feedCardInactive,
              ]}
            >
              {/* Full-width Feed Card Title */}
              <View style={styles.feedCardHeader}>
                <Text style={styles.feedCardTitle} numberOfLines={2}>
                  {idx + 1}. {card.feedName}
                </Text>
              </View>

              {/* Row 1 (3 boxes across): Total Supply | Feed In | Feed Out */}
              <View style={styles.threeBoxRow}>
                <View style={styles.threeBoxCell}>
                  <Text style={styles.statLabel}>Total Supply</Text>
                  <Text style={styles.statValue}>{card.totalSupply} bags</Text>
                </View>
                <View style={styles.threeBoxCell}>
                  <Text style={styles.statLabel}>Feed In</Text>
                  <Text style={styles.statValue}>{card.feedIn} bags</Text>
                </View>
                <View style={styles.threeBoxCell}>
                  <Text style={styles.statLabel}>Feed Out</Text>
                  <Text style={styles.statValue}>{card.feedOut} bags</Text>
                </View>
              </View>

              {/* Row 2 (aligned below): Total Consumed (1 col) + Feed Balance (2 cols wide) */}
              <View style={styles.secondStatsRow}>
                <View style={styles.consumedBox}>
                  <Text style={styles.statLabel}>Total Consumed</Text>
                  <Text style={styles.statValue}>{card.totalConsumed} bags</Text>
                </View>
                <View
                  style={[
                    styles.balanceWideBox,
                    isFeedEditable ? styles.balanceWideActive : styles.balanceWideInactive,
                  ]}
                >
                  <Text
                    style={[
                      styles.balanceWideLabel,
                      isFeedEditable ? styles.balanceWideLabelActive : null,
                    ]}
                  >
                    Feed Balance
                  </Text>
                  <Text
                    style={[
                      styles.balanceWideValue,
                      isFeedEditable ? styles.balanceWideValueActive : null,
                    ]}
                  >
                    {liveBalance.toLocaleString()} bags
                  </Text>
                </View>
              </View>

              {/* Editable Fields Row (Read-only when feed balance is 0) */}
              <View style={styles.inputsRow}>
                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>Feed Consumed (bags)</Text>
                  <View
                    style={[
                      styles.inputWrapper,
                      isFeedEditable && styles.inputWrapperEditableActive,
                      !isFeedEditable && styles.inputWrapperDisabled,
                      Boolean(fieldError) && styles.inputWrapperError,
                    ]}
                  >
                    <TextInput
                      style={[styles.textInput, !isFeedEditable && styles.textInputDisabled]}
                      keyboardType="numeric"
                      editable={isFeedEditable}
                      value={String(currentConsumed)}
                      onChangeText={val => isFeedEditable && onChangeInput(typeId, 'consumed', val)}
                      placeholder="0"
                      placeholderTextColor="#888888"
                    />
                  </View>
                  {fieldError ? <Text style={styles.feedErrorText}>{fieldError}</Text> : null}
                </View>

                <View style={styles.inputCol}>
                  <Text style={styles.inputLabel}>Feeder Feed (bags)</Text>
                  <View style={[styles.inputWrapper, !isFeedEditable && styles.inputWrapperDisabled]}>
                    <TextInput
                      style={[styles.textInput, !isFeedEditable && styles.textInputDisabled]}
                      keyboardType="numeric"
                      editable={isFeedEditable}
                      value={String(currentFeeder)}
                      onChangeText={val => isFeedEditable && onChangeInput(typeId, 'feederFeed', val)}
                      placeholder="0"
                      placeholderTextColor="#888888"
                    />
                  </View>
                </View>
              </View>
            </View>
          );
        })}

        {/* Orange Late-Feed Exclusion Hint */}
        {hasExcludedLateFeed ? (
          <View style={styles.lateFeedHintBox}>
            <Ionicons name="information-circle" size={18} color={colors.warning} style={styles.hintIcon} />
            <Text style={styles.lateFeedHintText}>
              {formConfig.notes.lateFeedHint} ({excludedLateFeedKg} bags received after transaction date was excluded).
            </Text>
          </View>
        ) : null}

        {/* Official Website Red Note */}
        <View style={styles.noteBox}>
          <Text style={styles.noteText}>{formConfig.notes.feedNote}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  sectionHeader: {
    backgroundColor: colors.sectionHeader,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.panelBorder,
  },
  sectionHeaderText: {
    fontSize: typography.fontSize.body,
    fontWeight: typography.fontWeight.bold,
    color: colors.sectionHeaderText,
  },
  contentBody: {
    padding: spacing.sm,
  },
  feedCard: {
    borderWidth: 1.5,
    borderColor: colors.tableBorder, // Cyan #34AADC
    borderRadius: layout.borderRadius.xs,
    backgroundColor: '#FFFFFF',
    padding: spacing.sm,
    marginBottom: spacing.sm,
  },
  feedCardInactive: {
    borderWidth: 1,
    borderColor: colors.panelBorder,
  },
  feedCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: '#EEF4F5',
    paddingBottom: 6,
  },
  feedCardTitle: {
    flex: 1,
    fontSize: typography.fontSize.subtitle,
    fontWeight: typography.fontWeight.bold,
    color: colors.sectionHeaderText,
  },
  neutralInfoBox: {
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    alignItems: 'center',
  },
  neutralInfoText: {
    fontSize: typography.fontSize.small,
    color: '#475569',
    textAlign: 'center',
  },
  threeBoxRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 6,
  },
  threeBoxCell: {
    flex: 1,
    backgroundColor: colors.inputReadOnly,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    padding: 6,
  },
  secondStatsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
    marginBottom: 8,
  },
  consumedBox: {
    flex: 1,
    backgroundColor: colors.inputReadOnly,
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    padding: 6,
  },
  balanceWideBox: {
    flex: 2,
    borderRadius: layout.borderRadius.xs,
    paddingHorizontal: 8,
    paddingVertical: 6,
    justifyContent: 'center',
  },
  balanceWideActive: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1.5,
    borderColor: colors.tableBorder,
  },
  balanceWideInactive: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.panelBorder,
  },
  balanceWideLabel: {
    fontSize: typography.fontSize.tiny,
    fontWeight: typography.fontWeight.bold,
    color: '#475569',
  },
  balanceWideLabelActive: {
    color: '#075985',
  },
  balanceWideValue: {
    fontSize: typography.fontSize.subtitle,
    fontWeight: '800',
    color: '#1E293B',
    marginTop: 1,
  },
  balanceWideValueActive: {
    color: '#0C4A6E',
  },
  inputWrapperEditableActive: {
    borderWidth: 1.5,
    borderColor: colors.tableBorder,
  },
  inputWrapperError: {
    borderColor: '#D97706',
    backgroundColor: '#FFFBEB',
  },
  feedErrorText: {
    fontSize: typography.fontSize.tiny,
    color: '#B45309',
    fontWeight: typography.fontWeight.bold,
    marginTop: 3,
  },
  statLabel: {
    fontSize: 10,
    color: '#334155',
    fontWeight: typography.fontWeight.bold,
  },
  statValue: {
    fontSize: typography.fontSize.small,
    fontWeight: typography.fontWeight.bold,
    color: '#000000',
    marginTop: 2,
  },
  inputsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  inputCol: {
    width: '48%',
  },
  inputLabel: {
    fontSize: typography.fontSize.tiny,
    fontWeight: typography.fontWeight.bold,
    color: colors.labelText,
    marginBottom: 4,
  },
  inputWrapper: {
    backgroundColor: colors.inputEditable, // Cream #FFFCF9
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    paddingHorizontal: spacing.sm,
    minHeight: layout.minTouchTarget,
    justifyContent: 'center',
  },
  inputWrapperDisabled: {
    backgroundColor: colors.inputReadOnly, // Grey #DCE1E2 when feed balance is 0
  },
  textInput: {
    fontSize: typography.fontSize.body,
    color: '#000000',
    paddingVertical: 4,
  },
  textInputDisabled: {
    color: '#555555',
  },
  lateFeedHintBox: {
    flexDirection: 'row',
    backgroundColor: '#FFF8E1',
    borderWidth: 1,
    borderColor: '#FFE082',
    borderRadius: layout.borderRadius.xs,
    padding: spacing.sm,
    marginVertical: spacing.xs,
    alignItems: 'center',
  },
  hintIcon: {
    marginRight: spacing.xs,
  },
  lateFeedHintText: {
    flex: 1,
    fontSize: typography.fontSize.tiny + 1,
    color: '#8D6E63',
    fontWeight: typography.fontWeight.medium,
  },
  noteBox: {
    marginTop: spacing.xs,
    paddingTop: spacing.xs,
  },
  noteText: {
    fontSize: typography.fontSize.tiny + 1,
    color: colors.noteRed,
    fontWeight: typography.fontWeight.bold,
    fontStyle: 'italic',
  },
});
