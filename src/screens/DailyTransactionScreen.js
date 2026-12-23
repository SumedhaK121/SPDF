/**
 * DailyTransactionScreen
 * Mobile implementation matching all live portal rules:
 * - Farmer selection starts on "--select farmer--" (form hidden until supervisor picks a farmer)
 * - No Switch Branch button (must Logout and re-login to change branch)
 * - Transaction Date driven by HeaderDetails.transactionNextDate
 * - Senior datevalidation(): diff > 4 || diff < 0 pops "Date Validation Alert!!!" and disables Save, while keeping Feed Cards visible
 * - Zero-balance feeds locked; Feed Consumed <= Feed Balance validation disables Save
 * - 3-column mobile Feed cards with Feed Balance highlighted in wide 2-col box & (bags) units
 * - Offline AsyncStorage caching + SaveDailyEntry POST + automatic queue sync
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  StyleSheet,
  Alert,
  KeyboardAvoidingView,
  Platform,
  TouchableOpacity,
  Modal,
  AppState,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, typography, layout, spacing } from '../theme';
import { formConfig } from '../config/formConfig';
import { useSession } from '../context/SessionContext';
import { farmService } from '../services/farmService';
import { feedService } from '../services/feedService';
import { transactionService } from '../services/transactionService';
import {
  formatWebsiteDate,
  normalizeToIsoDateKey,
  isInvalidTransactionDate,
  getDateValidationMessage,
} from '../utils/dateUtils';
import { parseSafeNumber, formatNumber } from '../utils/numberUtils';
import { calculateMortalitySummary } from '../utils/mortalityCalculations';

import AppBar from '../components/AppBar';
import SelectionSummary from '../components/SelectionSummary';
import SelectField from '../components/SelectField';
import FormInput from '../components/FormInput';
import ReadOnlyField from '../components/ReadOnlyField';
import FeedSection from '../components/FeedSection';
import MortalitySection from '../components/MortalityReasonRow';
import AppButton from '../components/AppButton';
import { LoadingView } from '../components/StateViews';

export default function DailyTransactionScreen({ navigation }) {
  const insets = useSafeAreaInsets();
  const {
    currentUser,
    activeBranch,
    activeSupervisor,
    activeFarm,
    selectFarm,
    updateActiveBatch,
    refreshQueueStatus,
    syncNow,
    logout,
  } = useSession();

  const [loadingFarms, setLoadingFarms] = useState(true);
  const [refreshingScreen, setRefreshingScreen] = useState(false);
  const [farmsList, setFarmsList] = useState([]);
  const [farmsNotice, setFarmsNotice] = useState('');

  const [loadingDetails, setLoadingDetails] = useState(false);
  const [headerDetails, setHeaderDetails] = useState(null);
  const [feedItems, setFeedItems] = useState([]);
  const [feedEmptyMsg, setFeedEmptyMsg] = useState('');
  const [offlineBannerMsg, setOfflineBannerMsg] = useState('');
  const [mortalityReasons, setMortalityReasons] = useState([]);

  const [saving, setSaving] = useState(false);
  const [alreadySavedForDate, setAlreadySavedForDate] = useState(false);

  // Date Validation Alert modal state
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [dateModalTitle, setDateModalTitle] = useState('Date Validation Alert!!!');
  const [dateModalMessage, setDateModalMessage] = useState('Invalid Transaction\nDate!!!');

  // Form inputs (all numeric inputs default empty string so light placeholder '0' shows cleanly)
  const [averageBodyWeight, setAverageBodyWeight] = useState('');
  const [totalCulls, setTotalCulls] = useState('');
  const [mortalityRows, setMortalityRows] = useState([{ reason: '', reasonId: null, quantity: '' }]);
  const [feedInputs, setFeedInputs] = useState({});
  const [formErrors, setFormErrors] = useState({});

  const resetFormInputs = useCallback(() => {
    setAverageBodyWeight('');
    setTotalCulls('');
    setMortalityRows([{ reason: '', reasonId: null, quantity: '' }]);
    setFeedInputs({});
    setFormErrors({});
  }, []);

  // Redirect to Login if session missing
  useEffect(() => {
    if (!currentUser) {
      navigation.replace('Login');
    } else if (!activeBranch) {
      navigation.replace('BranchSelection');
    }
  }, [currentUser, activeBranch, navigation]);

  // Load farms + mortality reasons on branch/supervisor change
  useEffect(() => {
    let cancelled = false;
    async function loadInitial() {
      const supId = activeSupervisor?.supId ?? currentUser?.supId ?? currentUser?.userId;
      const branchId = activeBranch?.branchId ?? activeBranch?.id;
      if (!supId || branchId === null || branchId === undefined) {
        setLoadingFarms(false);
        return;
      }

      setLoadingFarms(true);
      setFarmsNotice('');

      const [farmsRes, reasonsRes] = await Promise.all([
        farmService.getLiveFarms(branchId, supId),
        transactionService.getLiveMortalityReasons(),
      ]);

      if (cancelled) return;
      setFarmsList(farmsRes.farms || []);
      setMortalityReasons(reasonsRes || []);

      if (farmsRes.fromCache) {
        setFarmsNotice('Offline mode: loaded cached farms from local storage.');
      } else if ((farmsRes.farms || []).length === 0) {
        setFarmsNotice('No farms available right now.');
      } else {
        setFarmsNotice('Please select a Farmer Name above to open the daily transaction form.');
      }
      setLoadingFarms(false);
    }

    loadInitial();
    return () => {
      cancelled = true;
    };
  }, [activeBranch, activeSupervisor, currentUser]);

  // Load HeaderDetails + FarmTotalFeeds for selected farm
  const loadFarmDetailsAndFeeds = useCallback(
    async (farm, showModalOnDateBlock = true) => {
      if (!farm) {
        setHeaderDetails(null);
        setFeedItems([]);
        setOfflineBannerMsg('');
        setFeedEmptyMsg('');
        setAlreadySavedForDate(false);
        return;
      }

      setLoadingDetails(true);
      setOfflineBannerMsg('');
      setFeedEmptyMsg('');

      const farmIdNum = farm.farmId ?? farm.id;
      const headerRes = await farmService.getLiveHeaderDetails(farmIdNum);

      if (!headerRes.header) {
        setHeaderDetails(null);
        setFeedItems([]);
        updateActiveBatch(null);
        setFeedEmptyMsg('Chicks not updated');
        if (showModalOnDateBlock) {
          setDateModalTitle('Notice');
          setDateModalMessage('Chicks not updated');
          setDateModalVisible(true);
        }
        setLoadingDetails(false);
        return;
      }

      const hdr = headerRes.header;
      setHeaderDetails(hdr);
      updateActiveBatch({
        id: hdr.batchId,
        batchNumber: hdr.batchId,
        batchName: hdr.batchName || String(hdr.batchId || ''),
        chicksHouse: hdr.chicksHouse,
        placeDate: hdr.placeDate,
      });

      const txDateKey = normalizeToIsoDateKey(hdr.transactionNextDate);
      if (!headerRes.fromCache && txDateKey) {
        await transactionService.reconcileLiveSavedRecordsWithHeader(
          farmIdNum,
          hdr.batchId,
          txDateKey
        );
      }

      const isInactiveFarm =
        !Number(hdr.batchId ?? 0) ||
        Number(hdr.chicksHouse ?? 0) <= 0 ||
        Number(hdr.birdBalance ?? 0) <= 0 ||
        !txDateKey;
      const isBadDate = Boolean(txDateKey) && isInvalidTransactionDate(txDateKey);
      const isDup = txDateKey
        ? await transactionService.isLiveEntrySavedForFarmDate(farmIdNum, txDateKey, {
            fromCache: headerRes.fromCache,
          })
        : false;
      setAlreadySavedForDate(isDup);

      if (showModalOnDateBlock && isInactiveFarm) {
        setDateModalTitle('Notice');
        setDateModalMessage('Chicks not updated');
        setDateModalVisible(true);
      } else if (showModalOnDateBlock && isBadDate) {
        setDateModalTitle('Date Validation Alert!!!');
        setDateModalMessage(getDateValidationMessage(txDateKey));
        setDateModalVisible(true);
      } else if (showModalOnDateBlock && isDup) {
        setDateModalTitle('Already Entered');
        setDateModalMessage(
          `Already entered for ${formatWebsiteDate(txDateKey)}.\nOnly one transaction per farmer per batch per day is allowed.`
        );
        setDateModalVisible(true);
      }

      // Always load FarmTotalFeeds so Feed Consumption cards stay visible even on invalid transaction dates
      const feedRes = await feedService.getLiveFarmTotalFeeds({
        farmId: farmIdNum,
        farmerId: hdr.farmerId,
        farmBatch: hdr.batchId,
        transactionDate: txDateKey || String(hdr.transactionNextDate || '').split('T')[0],
      });

      setFeedItems(feedRes.items || []);
      if ((feedRes.items || []).length === 0) {
        setFeedEmptyMsg('No feed details available for this farm batch.');
      }
      if (headerRes.fromCache || feedRes.fromCache) {
        setOfflineBannerMsg(
          'Offline mode: showing last cached farm details. Entries saved now will sync when online.'
        );
      }
      setLoadingDetails(false);
    },
    [updateActiveBatch]
  );

  const lastAutoRefreshRef = useRef(0);

  // If farm is already restored on mount, load its header & feeds cleanly
  useEffect(() => {
    if (activeFarm) {
      loadFarmDetailsAndFeeds(activeFarm, false);
    }
  }, []);

  // Automatically reflect deleted/updated server entries when returning to this screen or reopening the app
  const silentAutoRefresh = useCallback(() => {
    if (!activeFarm || loadingDetails) return;
    const now = Date.now();
    if (now - lastAutoRefreshRef.current < 2500) return;
    lastAutoRefreshRef.current = now;
    loadFarmDetailsAndFeeds(activeFarm, false);
  }, [activeFarm, loadingDetails, loadFarmDetailsAndFeeds]);

  useFocusEffect(
    useCallback(() => {
      silentAutoRefresh();
    }, [silentAutoRefresh])
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        silentAutoRefresh();
      }
    });
    return () => sub.remove();
  }, [silentAutoRefresh]);

  // Refresh farms + active farmer details in-place without logging out
  const handleRefreshForm = useCallback(async () => {
    const supId = activeSupervisor?.supId ?? currentUser?.supId ?? currentUser?.userId;
    const branchId = activeBranch?.branchId ?? activeBranch?.id;
    setRefreshingScreen(true);
    try {
      await syncNow();
      if (supId && branchId !== null && branchId !== undefined) {
        const [farmsRes, reasonsRes] = await Promise.all([
          farmService.getLiveFarms(branchId, supId),
          transactionService.getLiveMortalityReasons(),
        ]);
        setFarmsList(farmsRes.farms || []);
        setMortalityReasons(reasonsRes || []);
      }
      if (activeFarm) {
        await loadFarmDetailsAndFeeds(activeFarm, false);
      }
    } finally {
      setRefreshingScreen(false);
    }
  }, [activeBranch, activeSupervisor, currentUser, activeFarm, loadFarmDetailsAndFeeds, syncNow]);

  // Dismiss validation/notice modal -> keep user logged in on the form & refresh status silently
  const handleDismissDateModal = useCallback(() => {
    setDateModalVisible(false);
    if (activeFarm && !loadingDetails) {
      loadFarmDetailsAndFeeds(activeFarm, false);
    }
  }, [activeFarm, loadingDetails, loadFarmDetailsAndFeeds]);

  const handleSelectFarmOption = (farmOption) => {
    if (activeFarm && String(activeFarm.id) === String(farmOption.id)) return;
    resetFormInputs();
    selectFarm(farmOption);
    loadFarmDetailsAndFeeds(farmOption, true);
  };

  // Calculations
  const mortSummary = useMemo(
    () => calculateMortalitySummary(mortalityRows, '', 'derived'),
    [mortalityRows]
  );
  const todayMortality = mortSummary.totalMortality;
  const todayCullsNum = parseSafeNumber(totalCulls, 0);

  const txDateKey = useMemo(
    () => normalizeToIsoDateKey(headerDetails?.transactionNextDate),
    [headerDetails]
  );
  const isInvalidDate = useMemo(() => isInvalidTransactionDate(txDateKey), [txDateKey]);

  const feedCards = useMemo(() => {
    return (feedItems || []).map((item, idx) => ({
      feedTypeId: String(item.fd_line_item_id ?? item.item_id ?? idx),
      feedName: item.item_name || `Feed ${idx + 1}`,
      totalSupply: Number(item.feedSupply ?? 0).toLocaleString(),
      feedIn: Number(item.receivedQty ?? 0).toLocaleString(),
      feedOut: Number(item.transferQty ?? 0).toLocaleString(),
      totalConsumed: Number(item.totalConsumption ?? 0).toLocaleString(),
      baseBalance: Number(item.feedBalance ?? 0),
      feedBalance: Number(item.feedBalance ?? 0),
    }));
  }, [feedItems]);

  const feedValidation = useMemo(() => {
    const errs = [];
    feedCards.forEach(card => {
      if (card.baseBalance <= 0) return;
      const entry = feedInputs[card.feedTypeId] || {};
      const val = parseFloat(entry.consumed || '0') || 0;
      if (val < 0) {
        errs.push(`${card.feedName}: Feed Consumed cannot be negative.`);
      } else if (val > card.baseBalance) {
        errs.push(
          `Feed Consumed (${val}) cannot exceed Feed Balance (${card.baseBalance}) for ${card.feedName}.`
        );
      }
    });
    return { isValid: errs.length === 0, errors: errs };
  }, [feedCards, feedInputs]);

  const totalFeedToday = useMemo(() => {
    let sum = 0;
    feedCards.forEach(card => {
      if (card.baseBalance <= 0) return;
      const val = parseFloat(feedInputs[card.feedTypeId]?.consumed || '0') || 0;
      if (val > 0) sum += val;
    });
    return Number(sum.toFixed(3));
  }, [feedCards, feedInputs]);

  const liveBirdBalance = useMemo(() => {
    if (!headerDetails) return '-';
    const base = Number(headerDetails.birdBalance ?? 0);
    return Math.max(0, base - todayMortality - todayCullsNum).toLocaleString();
  }, [headerDetails, todayMortality, todayCullsNum]);

  const liveFarmTotalMort = useMemo(() => {
    if (!headerDetails) return '-';
    return (Number(headerDetails.farmTotalMort ?? 0) + todayMortality).toLocaleString();
  }, [headerDetails, todayMortality]);

  const liveFarmTotalCulls = useMemo(() => {
    if (!headerDetails) return '-';
    return (Number(headerDetails.farmTotalCull ?? 0) + todayCullsNum).toLocaleString();
  }, [headerDetails, todayCullsNum]);

  const isInactiveFarm = useMemo(() => {
    if (!headerDetails) return true;
    const batchNum = Number(headerDetails.batchId ?? 0);
    const chicksPlaced = Number(headerDetails.chicksHouse ?? 0);
    const birdBal = Number(headerDetails.birdBalance ?? 0);
    return !batchNum || chicksPlaced <= 0 || birdBal <= 0 || !txDateKey;
  }, [headerDetails, txDateKey]);

  const isSaveDisabled =
    !activeFarm ||
    loadingDetails ||
    !headerDetails ||
    isInactiveFarm ||
    isInvalidDate ||
    alreadySavedForDate ||
    !feedValidation.isValid ||
    saving;

  const handleAddMortalityRow = () => {
    setMortalityRows(prev => [...prev, { reason: '', reasonId: null, quantity: '' }]);
  };

  const handleRemoveMortalityRow = (index) => {
    setMortalityRows(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleChangeMortalityRow = (index, field, value, reasonIdValue = undefined) => {
    setMortalityRows(prev => {
      const updated = [...prev];
      const nextRow = { ...updated[index], [field]: value };
      if (reasonIdValue !== undefined) {
        nextRow.reasonId = reasonIdValue;
      }
      updated[index] = nextRow;
      return updated;
    });
  };

  const handleChangeFeedInput = (typeId, field, value) => {
    setFeedInputs(prev => ({
      ...prev,
      [String(typeId)]: {
        ...(prev[String(typeId)] || {}),
        [field]: value,
      },
    }));
  };

  const handleLogoutPress = () => {
    Alert.alert('Logout', 'Are you sure you want to logout?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Logout',
        style: 'destructive',
        onPress: async () => {
          await logout();
          navigation.replace('Login');
        },
      },
    ]);
  };

  const handleSave = async () => {
    if (!activeFarm) {
      Alert.alert('Select Farmer', 'Please select a Farmer Name first.');
      return;
    }
    if (loadingDetails) {
      Alert.alert('Please Wait', 'Loading farm details...');
      return;
    }
    if (!headerDetails || isInactiveFarm) {
      setDateModalTitle('Notice');
      setDateModalMessage('Chicks not updated');
      setDateModalVisible(true);
      return;
    }
    if (isInvalidDate) {
      setDateModalTitle('Date Validation Alert!!!');
      setDateModalMessage(getDateValidationMessage(txDateKey));
      setDateModalVisible(true);
      return;
    }
    if (alreadySavedForDate) {
      Alert.alert(
        'Already Entered',
        `Already entered for ${formatWebsiteDate(txDateKey)}. Only one transaction per farmer per batch per day is allowed.`
      );
      return;
    }

    const abwNum = parseFloat(averageBodyWeight || '0');
    if (!averageBodyWeight.trim() || isNaN(abwNum) || abwNum <= 0) {
      setFormErrors({ averageBodyWeight: 'Average body Weight must be > 0.' });
      Alert.alert('Validation Error', 'Average body Weight (ABW) is required and must be greater than 0.');
      return;
    }

    // Require reason when any row has quantity > 0
    const missingReason = mortalityRows.some(r => {
      const qty = parseInt(r.quantity || '0', 10) || 0;
      return qty > 0 && !r.reason;
    });
    if (missingReason) {
      Alert.alert(
        'Mortality Reason Required',
        'Please select a mortality reason for all rows where quantity is greater than 0 before saving.'
      );
      return;
    }

    if (!feedValidation.isValid) {
      Alert.alert('Validation Error', feedValidation.errors[0]);
      return;
    }

    setFormErrors({});
    try {
      setSaving(true);
      const res = await transactionService.saveOrQueueLiveEntry({
        headerDetails,
        farm: activeFarm,
        supervisor: activeSupervisor,
        branchId: activeBranch?.branchId ?? activeBranch?.id ?? 0,
        branchName: activeBranch?.name || '',
        txDateKey,
        abw: abwNum,
        culls: todayCullsNum,
        mort: todayMortality,
        feedItems,
        feedInputs,
        mortRows: mortalityRows,
      });

      await refreshQueueStatus();
      if (res.rejected) {
        setAlreadySavedForDate(false);
        Alert.alert('Save Error', res.lastError || 'Server rejected the daily transaction.');
        return;
      }

      setAlreadySavedForDate(true);

      const statusMsg = res.synced
        ? `Saved and synced to server at ${res.savedAtDisplay}.${res.headerId ? `\nHeader ID: ${res.headerId}` : ''}`
        : `Saved locally at ${res.savedAtDisplay}.\nNo internet connection or server unreachable — queued offline for auto-sync.${res.lastError ? `\n(${res.lastError})` : ''}`;

      Alert.alert('Saved Successfully', statusMsg, [
        {
          text: 'Stay',
          style: 'cancel',
          onPress: () => {
            if (res.synced) {
              loadFarmDetailsAndFeeds(activeFarm, false);
            }
          },
        },
        {
          text: 'View Broiler Record',
          onPress: () => navigation.navigate('BroilerRecords'),
        },
      ]);
    } catch (err) {
      Alert.alert('Save Error', err?.message || 'Unable to save daily transaction.');
    } finally {
      setSaving(false);
    }
  };

  const renderAppBarActions = () => (
    <View style={styles.headerActionsRow}>
      <TouchableOpacity
        onPress={handleRefreshForm}
        style={styles.refreshHeaderBtn}
        accessibilityLabel="Refresh"
        hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      >
        <Ionicons name="refresh-outline" size={19} color="#FFFFFF" />
      </TouchableOpacity>
      <TouchableOpacity onPress={handleLogoutPress} style={styles.logoutBtn}>
        <Text style={styles.logoutText}>Logout</Text>
      </TouchableOpacity>
    </View>
  );

  if (loadingFarms) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']}>
        <AppBar
          title="Daily Transaction"
          rightAction={renderAppBarActions()}
        />
        <LoadingView message="Loading farms..." />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <AppBar
        title="Daily Transaction"
        rightAction={renderAppBarActions()}
      />
      <SelectionSummary />

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshingScreen}
              onRefresh={handleRefreshForm}
              colors={[colors.appBar]}
            />
          }
        >
          {/* A. Select Farmer Dropdown (Form stays hidden until supervisor chooses) */}
          <View style={styles.panel}>
            <View style={styles.panelHeader}>
              <Text style={styles.panelHeaderText}>Select Farmer</Text>
            </View>
            <View style={styles.panelBody}>
              <SelectField
                label="Farmer Name"
                required
                value={activeFarm}
                options={farmsList}
                onSelect={handleSelectFarmOption}
                placeholder="--select farmer--"
                labelExtractor={f => f.farmName || f.farmerName}
                subLabelExtractor={f => `ID: ${f.farmId || f.id}`}
              />
              {!activeFarm ? (
                <View style={styles.neutralBanner}>
                  <Text style={styles.neutralBannerText}>{farmsNotice}</Text>
                </View>
              ) : null}
            </View>
          </View>

          {activeFarm ? (
            loadingDetails ? (
              <View style={styles.loadingCard}>
                <Text style={styles.loadingCardText}>Loading farm header & feed details...</Text>
              </View>
            ) : (
              <>
                {offlineBannerMsg ? (
                  <View style={styles.offlineBanner}>
                    <Text style={styles.offlineBannerText}>{offlineBannerMsg}</Text>
                  </View>
                ) : null}

                {/* B. Daily Transaction Header Fields */}
                <View style={styles.panel}>
                  <View style={styles.panelHeader}>
                    <Text style={styles.panelHeaderText}>Daily Transaction</Text>
                  </View>
                  <View style={styles.panelBody}>
                    <ReadOnlyField
                      label="Farm Name *"
                      value={headerDetails?.farmerName?.trim() || activeFarm.farmName}
                    />
                    <ReadOnlyField
                      label="Supervisor Name"
                      value={headerDetails?.supervisorName?.trim() || activeSupervisor?.name}
                    />

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Farm Total Feed Consumed"
                          value={
                            headerDetails
                              ? Number(headerDetails.totalFeedCom ?? 0).toLocaleString()
                              : '-'
                          }
                        />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Transaction Date"
                          value={txDateKey ? formatWebsiteDate(txDateKey) : '-'}
                          highlight
                        />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <FormInput
                          label="Average body Weight"
                          required
                          value={averageBodyWeight}
                          onChangeText={setAverageBodyWeight}
                          keyboardType="numeric"
                          placeholder="0"
                          suffix="g"
                          error={formErrors.averageBodyWeight}
                        />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Today Total Mortality"
                          value={String(todayMortality)}
                          suffix="birds"
                        />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Farm Total Feed Supply"
                          value={
                            headerDetails
                              ? Number(headerDetails.totalFeedSupply ?? 0).toLocaleString()
                              : '-'
                          }
                        />
                      </View>
                      <View style={styles.col}>
                        <FormInput
                          label="Total Culls"
                          value={totalCulls}
                          onChangeText={setTotalCulls}
                          keyboardType="numeric"
                          placeholder="0"
                          suffix="birds"
                        />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField label="Farm Total Mortality" value={liveFarmTotalMort} />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField label="Farm Total Culls" value={liveFarmTotalCulls} />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="No Of Chicks"
                          value={
                            headerDetails
                              ? Number(headerDetails.chicksHouse ?? 0).toLocaleString()
                              : '-'
                          }
                        />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField label="Bird Balance" value={liveBirdBalance} highlight />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Medicin Amount"
                          value={
                            headerDetails?.medicineAmount !== undefined &&
                            headerDetails?.medicineAmount !== null
                              ? Number(headerDetails.medicineAmount).toFixed(2)
                              : '-'
                          }
                        />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Total Bird Sale / Weight"
                          value={
                            headerDetails
                              ? `${headerDetails.birdSale ?? 0} / ${headerDetails.birdSaleWeight ?? 0}`
                              : '-'
                          }
                        />
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Yesterday ABW"
                          value={headerDetails ? String(headerDetails.yesterdayWeight ?? 0) : '-'}
                        />
                      </View>
                      <View style={styles.col}>
                        <ReadOnlyField
                          label="Yesterday Mortality"
                          value={
                            headerDetails ? String(headerDetails.yesterdayMortality ?? 0) : '-'
                          }
                        />
                      </View>
                    </View>
                  </View>
                </View>

                {/* C. Feed Consumption Cards */}
                <FeedSection
                  feedCards={feedCards}
                  inputs={feedInputs}
                  onChangeInput={handleChangeFeedInput}
                  emptyMessage={feedEmptyMsg}
                />

                <View style={styles.totalFeedBanner}>
                  <Text style={styles.totalFeedLabel}>Total Feed Consumed:</Text>
                  <Text style={styles.totalFeedValue}>{totalFeedToday} bags</Text>
                </View>

                {/* D. Daily Transaction Mortality */}
                <MortalitySection
                  rows={mortalityRows}
                  mode="derived"
                  reasonsList={mortalityReasons}
                  onAddRow={handleAddMortalityRow}
                  onRemoveRow={handleRemoveMortalityRow}
                  onChangeRow={handleChangeMortalityRow}
                />
              </>
            )
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Date Validation Modal matching portal design */}
      <Modal
        visible={dateModalVisible}
        transparent
        animationType="fade"
        onRequestClose={handleDismissDateModal}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.dateModalCard}>
            <View style={styles.dateModalHeader}>
              <Text style={styles.dateModalTitle}>{dateModalTitle}</Text>
              <TouchableOpacity onPress={handleDismissDateModal}>
                <Ionicons name="close" size={20} color="#092F3D" />
              </TouchableOpacity>
            </View>
            <View style={styles.dateModalBody}>
              <Text style={styles.dateModalText}>{dateModalMessage}</Text>
              <TouchableOpacity
                onPress={handleDismissDateModal}
                style={styles.dateModalOkBtn}
              >
                <Text style={styles.dateModalOkText}>OK</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* E. Bottom Action Bar kept safely above Android system navigation buttons */}
      <View
        style={[
          styles.fixedBottomBar,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
        <AppButton
          title="Broiler Record"
          onPress={() => {
            if (!activeFarm) {
              Alert.alert('Select Farm', 'Please select a farm first to view its Broiler Record.');
              return;
            }
            navigation.navigate('BroilerRecords');
          }}
          hasGreenBorder
          disabled={!activeFarm}
          style={styles.actionBtn}
          textStyle={{ fontSize: typography.fontSize.small }}
        />

        <AppButton
          title="Save"
          onPress={handleSave}
          loading={saving}
          disabled={isSaveDisabled}
          variant="primary"
          style={[styles.actionBtn, styles.saveBtn]}
          textStyle={{ fontSize: typography.fontSize.small }}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#EEF3F4' },
  headerActionsRow: { flexDirection: 'row', alignItems: 'center' },
  refreshHeaderBtn: { paddingHorizontal: 6, paddingVertical: 4, marginRight: 2 },
  logoutBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  logoutText: { color: '#FFFFFF', fontSize: 12, textDecorationLine: 'underline' },
  scrollContent: { padding: spacing.md, paddingBottom: 24 },
  panel: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    marginBottom: spacing.md,
    overflow: 'hidden',
  },
  panelHeader: {
    backgroundColor: colors.sectionHeader,
    paddingVertical: spacing.sm,
    paddingHorizontal: spacing.md,
    borderBottomWidth: 1,
    borderBottomColor: colors.panelBorder,
  },
  panelHeaderText: {
    fontSize: typography.fontSize.body,
    fontWeight: typography.fontWeight.bold,
    color: colors.sectionHeaderText,
  },
  panelBody: { padding: spacing.md },
  neutralBanner: {
    marginTop: spacing.xs,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    padding: spacing.sm,
  },
  neutralBannerText: {
    fontSize: typography.fontSize.tiny + 1,
    color: '#475569',
    textAlign: 'center',
  },
  loadingCard: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: colors.panelBorder,
    borderRadius: layout.borderRadius.xs,
    padding: 16,
    marginBottom: spacing.md,
    alignItems: 'center',
  },
  loadingCardText: { fontSize: typography.fontSize.small, color: '#64748B' },
  offlineBanner: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FCD34D',
    borderRadius: layout.borderRadius.xs,
    padding: spacing.sm,
    marginBottom: spacing.md,
  },
  offlineBannerText: {
    fontSize: typography.fontSize.tiny + 1,
    color: '#92400E',
    fontWeight: typography.fontWeight.bold,
    textAlign: 'center',
  },
  twoColRow: { flexDirection: 'row', justifyContent: 'space-between' },
  col: { width: '48%' },
  totalFeedBanner: {
    backgroundColor: '#F0F9FF',
    borderWidth: 1.5,
    borderColor: colors.tableBorder,
    borderRadius: layout.borderRadius.xs,
    padding: 10,
    marginBottom: spacing.md,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  totalFeedLabel: { fontSize: typography.fontSize.body, fontWeight: 'bold', color: '#0C4A6E' },
  totalFeedValue: { fontSize: typography.fontSize.subtitle + 1, fontWeight: 'bold', color: '#0C4A6E' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  dateModalCard: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#EFEFEF',
    borderWidth: 1,
    borderColor: '#769AB0',
    borderRadius: 4,
    overflow: 'hidden',
  },
  dateModalHeader: {
    backgroundColor: '#7CA3BA',
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dateModalTitle: { fontSize: 15, fontWeight: 'bold', color: '#000000' },
  dateModalBody: { padding: 20, alignItems: 'center' },
  dateModalText: { fontSize: 15, lineHeight: 22, color: '#000000', textAlign: 'center', marginBottom: 18 },
  dateModalOkBtn: {
    backgroundColor: '#7CA3BA',
    paddingHorizontal: 22,
    paddingVertical: 8,
    borderRadius: 4,
  },
  dateModalOkText: { color: '#FFFFFF', fontWeight: 'bold', fontSize: 14 },
  fixedBottomBar: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 10,
    paddingHorizontal: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.panelBorder,
    elevation: 6,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
  },
  actionBtn: {
    flex: 1,
    marginHorizontal: 4,
    minHeight: layout.minTouchTarget,
  },
  saveBtn: { backgroundColor: '#C5DFE2' },
});
