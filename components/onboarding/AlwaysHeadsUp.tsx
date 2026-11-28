import { fontFamily } from '@/constants/tokens';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';

/**
 * The heads-up about the prompt iOS shows on its own, days after "Always" is
 * granted — with a picture of its two buttons and the one to press. Shared
 * with the week-one card on Home.
 */
export default function AlwaysHeadsUp({ title, body }: { title: string; body: string }) {
    const { t } = useTranslation();
    return (
        <View style={styles.heads}>
            <View style={styles.headsText}>
                <Text style={styles.headsTitle}>{title}</Text>
                <Text style={styles.headsBody}>{body}</Text>
            </View>
            {/* Apple's own button labels, in its own colours: a picture of the prompt. */}
            <View style={styles.mini} accessible={false}>
                <Text style={styles.miniOption} numberOfLines={2}>{t('onboarding:achievement.headsUp.optionDowngrade')}</Text>
                <Text style={[styles.miniOption, styles.miniPick]} numberOfLines={1}>{t('onboarding:achievement.headsUp.optionKeep')}</Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    heads: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: 16,
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: 'rgba(232,210,0,0.5)',
        backgroundColor: 'rgba(232,210,0,0.05)',
        paddingHorizontal: 14,
        paddingVertical: 12,
        marginBottom: 10,
    },
    headsText: { flex: 1 },
    headsTitle: { color: '#F2F2F2', fontFamily: fontFamily.medium, fontWeight: '500', fontSize: 14, lineHeight: 18 },
    headsBody: { color: 'rgba(255,255,255,0.5)', fontFamily: fontFamily.light, fontSize: 12.5, lineHeight: 17, marginTop: 2 },
    mini: { width: 112, borderRadius: 9, backgroundColor: '#f2f2f6', overflow: 'hidden' },
    miniOption: { color: '#007aff', fontSize: 8.5, textAlign: 'center', paddingVertical: 5, paddingHorizontal: 3 },
    miniPick: { fontWeight: '700', backgroundColor: 'rgba(232,210,0,0.3)', borderWidth: 1.5, borderColor: '#c9a400' },
});
