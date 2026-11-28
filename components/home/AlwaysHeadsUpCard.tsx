import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import PermissionFixScreen from '@/components/PermissionFixScreen';
import AlwaysHeadsUp from '@/components/onboarding/AlwaysHeadsUp';
import { useAlwaysHeadsUp } from '@/hooks/useAlwaysHeadsUp';
import { trackEvent } from '@/lib/analytics';

const GOLD = '#E8D200';
const TEXT_PRIMARY = '#F2F2F2';
const TEXT_MUTED = 'rgba(255,255,255,0.4)';

/**
 * Home, week one: the card about "Always" location. See useAlwaysHeadsUp for
 * why it exists and when it shows.
 *
 * Two states, one slot. Before iOS's own follow-up prompt it is a heads-up
 * with a picture of that prompt's two buttons; if Always is then lost, the
 * same slot offers the fix. It sits inline with the other "you are not earning"
 * cards rather than as a sheet, and renders nothing on Android or for anyone
 * who has not granted Always since it shipped.
 */
export function AlwaysHeadsUpCard() {
    const { kind, gymName, dismiss, recheck } = useAlwaysHeadsUp();
    const { t } = useTranslation();
    const [fixing, setFixing] = useState(false);

    if (!kind) return null;

    if (kind === 'heads-up') {
        return (
            <View>
                <AlwaysHeadsUp
                    title={t('nudges:alwaysHeadsUp.title')}
                    body={gymName
                        ? t('nudges:alwaysHeadsUp.bodyGym', { gym: gymName })
                        : t('nudges:alwaysHeadsUp.body')}
                />
                <Pressable
                    hitSlop={10}
                    onPress={() => { trackEvent('always_heads_up_dismissed'); dismiss(); }}
                    style={styles.dismiss}
                    accessibilityRole="button"
                    accessibilityLabel={t('nudges:alwaysHeadsUp.dismiss')}
                >
                    <Ionicons name="close" size={15} color={TEXT_MUTED} />
                </Pressable>
            </View>
        );
    }

    // Always was on and is not any more.
    return (
        <>
            <View style={styles.card}>
                <View style={styles.row}>
                    <View style={styles.iconWrap}>
                        <Ionicons name="location-outline" size={16} color={GOLD} />
                    </View>
                    <View style={styles.text}>
                        <Text style={styles.title}>{t('nudges:alwaysLost.title')}</Text>
                        <Text style={styles.body}>
                            {gymName ? t('nudges:alwaysLost.bodyGym', { gym: gymName }) : t('nudges:alwaysLost.body')}
                        </Text>
                    </View>
                </View>
                <Pressable
                    onPress={() => { trackEvent('always_lost_fix_opened'); setFixing(true); }}
                    style={({ pressed }) => [styles.cta, pressed && { opacity: 0.85 }]}
                    accessibilityRole="button"
                >
                    <Text style={styles.ctaText}>{t('nudges:alwaysLost.cta')}</Text>
                </Pressable>
            </View>

            <PermissionFixScreen
                kind={fixing ? 'location-background' : null}
                onClose={() => {
                    setFixing(false);
                    // It also closes on a plain back-out — re-read rather than assume.
                    void recheck();
                }}
            />
        </>
    );
}

const styles = StyleSheet.create({
    dismiss: { position: 'absolute', top: 6, right: 6, padding: 4 },
    card: {
        backgroundColor: 'rgba(232,210,0,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.15)',
        borderRadius: 14,
        padding: 14,
        gap: 12,
    },
    row: { flexDirection: 'row', gap: 12 },
    iconWrap: {
        width: 30,
        height: 30,
        borderRadius: 15,
        backgroundColor: 'rgba(232,210,0,0.12)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    text: { flex: 1, gap: 3 },
    title: { fontSize: 14, fontWeight: '500', color: TEXT_PRIMARY, letterSpacing: -0.2 },
    body: { fontSize: 12, fontWeight: '300', color: 'rgba(255,255,255,0.55)', lineHeight: 17 },
    cta: {
        height: 40,
        borderRadius: 20,
        backgroundColor: GOLD,
        alignItems: 'center',
        justifyContent: 'center',
    },
    ctaText: { color: '#0a0a0a', fontSize: 11, fontWeight: '700', letterSpacing: 1.4 },
});
