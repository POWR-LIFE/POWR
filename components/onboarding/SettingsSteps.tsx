import { fontFamily } from '@/constants/tokens';
import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

const GOLD = '#E8D200';

/** The route through iOS Settings as three numbered rows — the screen they are about to see, drawn. */
export default function SettingsSteps() {
    const { t } = useTranslation();
    return (
        <View style={styles.steps}>
            <View style={styles.step}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>1</Text></View>
                <Text style={styles.stepText}>{t('onboarding:auto.fix.step1')}</Text>
                <Text style={styles.stepAside}>›</Text>
            </View>
            <View style={styles.step}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>2</Text></View>
                <Text style={styles.stepText}>{t('onboarding:auto.fix.step2')}</Text>
                <Text style={styles.stepAside}>{t('onboarding:auto.fix.step2Now')} ›</Text>
            </View>
            <View style={[styles.step, styles.stepPick]}>
                <View style={styles.stepNum}><Text style={styles.stepNumText}>3</Text></View>
                <Text style={[styles.stepText, { fontWeight: '600' }]}>{t('onboarding:auto.fix.step3')}</Text>
                <Ionicons name="checkmark" size={17} color="#007aff" />
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    // Drawn in iOS's own colours on purpose: it is a picture of Settings.
    steps: { borderRadius: 16, backgroundColor: '#f2f2f6', overflow: 'hidden' },
    step: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: 'rgba(60,60,67,0.25)',
    },
    stepPick: { backgroundColor: 'rgba(232,210,0,0.25)', borderWidth: 2, borderColor: GOLD, borderTopWidth: 2, borderTopColor: GOLD },
    stepNum: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#0a0a0a', alignItems: 'center', justifyContent: 'center' },
    stepNumText: { color: GOLD, fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 12 },
    stepText: { flex: 1, color: '#000', fontSize: 16 },
    stepAside: { color: '#8a8a8e', fontSize: 15 },
});
