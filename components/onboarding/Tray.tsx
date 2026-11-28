import { fontFamily } from '@/constants/tokens';
import { forwardRef, type ReactNode } from 'react';
import { Trans } from 'react-i18next';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/**
 * The part of an onboarding step that changes: everything under the member
 * card. One shape for all seven steps — a line of small caps, a two-weight
 * headline, at most one sentence, the thing to do, and the button pinned to
 * the bottom — so moving between steps reads as the tray changing under a
 * card that stays put, not as a new page.
 *
 * Copy is deliberately short. Members spent a median of 7 and 11 seconds on
 * the two location pages, each carrying 60–70 words: nobody was reading them.
 */

const GOLD = '#E8D200';

export function Tray({
    children,
    footer,
    scroll = true,
    contentStyle,
    testID,
}: {
    children: ReactNode;
    /** Pinned under the content: the button, and any quiet link beneath it. */
    footer?: ReactNode;
    /** Off for steps that own their scrolling (a map with a list under it). */
    scroll?: boolean;
    contentStyle?: StyleProp<ViewStyle>;
    testID?: string;
}) {
    const insets = useSafeAreaInsets();
    const body = scroll ? (
        <ScrollView
            style={styles.flex}
            contentContainerStyle={[styles.content, contentStyle]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
        >
            {children}
        </ScrollView>
    ) : (
        <View style={[styles.flex, styles.content, contentStyle]}>{children}</View>
    );
    return (
        <KeyboardAvoidingView
            style={styles.flex}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            testID={testID}
        >
            {body}
            {footer != null && (
                <View style={[styles.footer, { paddingBottom: insets.bottom + 20 }]}>{footer}</View>
            )}
        </KeyboardAvoidingView>
    );
}

export function Eyebrow({ children, tone, icon }: { children: ReactNode; tone?: 'ok'; icon?: ReactNode }) {
    return (
        <View style={styles.eyebrowRow}>
            {icon}
            <Text style={[styles.eyebrow, tone === 'ok' && { color: '#00CC66' }]} numberOfLines={1}>{children}</Text>
        </View>
    );
}

/** A headline from a `<gold>…</gold>` translation: light white, bold gold. */
export function Headline({ i18nKey, values }: { i18nKey: string; values?: Record<string, unknown> }) {
    return (
        <Text style={styles.headline} accessibilityRole="header">
            <Trans i18nKey={i18nKey} values={values} components={{ gold: <Text style={styles.headlineGold} /> }} />
        </Text>
    );
}

export function Body({ children }: { children: ReactNode }) {
    return <Text style={styles.body}>{children}</Text>;
}

export const PrimaryButton = forwardRef<View, {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    busy?: boolean;
    /** "+20 POWR" — shown inside the button, and where the coin flies from. */
    bonus?: string;
    variant?: 'gold' | 'ghost';
    testID?: string;
}>(function PrimaryButton({ label, onPress, disabled = false, busy = false, bonus, variant = 'gold', testID }, ref) {
    return (
        <Pressable
            ref={ref}
            collapsable={false}
            testID={testID}
            accessibilityRole="button"
            accessibilityState={{ disabled: disabled || busy }}
            style={({ pressed }) => [
                styles.button,
                variant === 'ghost' && styles.buttonGhost,
                (disabled || busy) && styles.buttonDisabled,
                pressed && !disabled && { opacity: 0.86 },
            ]}
            onPress={onPress}
            disabled={disabled || busy}
        >
            {busy ? (
                <ActivityIndicator size="small" color={variant === 'ghost' ? GOLD : '#0a0a0a'} />
            ) : (
                <>
                    <Text style={[styles.buttonLabel, variant === 'ghost' && { color: GOLD }]} numberOfLines={1}>{label}</Text>
                    {!!bonus && (
                        <View style={styles.bonus}><Text style={styles.bonusLabel}>{bonus}</Text></View>
                    )}
                </>
            )}
        </Pressable>
    );
});

export function QuietLink({ label, onPress, testID }: { label: string; onPress: () => void; testID?: string }) {
    return (
        <Pressable onPress={onPress} hitSlop={8} style={styles.link} accessibilityRole="button" testID={testID}>
            <Text style={styles.linkLabel}>{label}</Text>
        </Pressable>
    );
}

/** The gold pill that sits beside a real system prompt, naming the answer that keeps things working. */
export function PromptHint({ label }: { label: string }) {
    return (
        <View style={styles.hintWrap} pointerEvents="none">
            <View style={styles.hint}>
                <Text style={styles.hintLabel}>{label}</Text>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    flex: { flex: 1 },
    content: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 12 },
    footer: { paddingHorizontal: 24, paddingTop: 8, gap: 6 },
    eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 },
    eyebrow: {
        color: 'rgba(255,255,255,0.32)',
        fontFamily: fontFamily.medium,
        fontWeight: '500',
        fontSize: 10,
        letterSpacing: 2.4,
        textTransform: 'uppercase',
        flexShrink: 1,
    },
    headline: {
        color: '#F2F2F2',
        fontFamily: fontFamily.extraLight,
        fontWeight: '200',
        fontSize: 32,
        lineHeight: 36,
        letterSpacing: -0.9,
        marginBottom: 10,
    },
    headlineGold: { color: GOLD, fontFamily: fontFamily.bold, fontWeight: '700' },
    body: {
        color: 'rgba(255,255,255,0.5)',
        fontFamily: fontFamily.light,
        fontWeight: '300',
        fontSize: 14,
        lineHeight: 20,
        marginBottom: 14,
    },
    button: {
        height: 52,
        borderRadius: 26,
        backgroundColor: GOLD,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        paddingHorizontal: 18,
    },
    buttonGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: 'rgba(232,210,0,0.35)' },
    buttonDisabled: { opacity: 0.3 },
    buttonLabel: {
        color: '#0a0a0a',
        fontFamily: fontFamily.bold,
        fontWeight: '700',
        fontSize: 12.5,
        letterSpacing: 1.5,
        textTransform: 'uppercase',
        flexShrink: 1,
    },
    bonus: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.16)' },
    bonusLabel: { color: '#0a0a0a', fontFamily: fontFamily.bold, fontWeight: '700', fontSize: 10, letterSpacing: 0.8 },
    link: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 10 },
    linkLabel: { color: 'rgba(255,255,255,0.45)', fontFamily: fontFamily.light, fontWeight: '300', fontSize: 13.5 },
    hintWrap: { alignItems: 'center', marginTop: 10 },
    hint: { height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: GOLD, justifyContent: 'center' },
    hintLabel: { color: '#0a0a0a', fontFamily: fontFamily.semiBold, fontWeight: '600', fontSize: 13 },
});
