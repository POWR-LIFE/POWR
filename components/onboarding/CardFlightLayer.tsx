import { fontFamily } from '@/constants/tokens';
import { forwardRef, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import { type CardRect } from './MemberCard';

/**
 * Draws the things that fly into the member card: a "+20" coin from the button
 * that earned it to the balance, a pick's icon from its tile to its ring, a pin
 * from a gym row to the card's map.
 *
 * It is the link between what the member just did and what the card gained —
 * without it the two happen in different halves of the screen and read as
 * unrelated. Flights never block anything: they resolve when they land, and a
 * flight with nowhere to start from (the control already unmounted) or with
 * motion switched off simply resolves at once, so the card still updates.
 */

const GOLD = '#E8D200';

export interface FlightLayerHandle {
    fly(input: {
        from: CardRect | null;
        to: CardRect | null;
        render: () => ReactNode;
        /** Rendered size of the flying thing at take-off. */
        size: { width: number; height: number };
        duration?: number;
    }): Promise<void>;
}

interface Flight {
    id: number;
    x: number;
    y: number;
    width: number;
    height: number;
    progress: Animated.Value;
    dx: number;
    dy: number;
    endScale: number;
    render: () => ReactNode;
}

const CardFlightLayer = forwardRef<FlightLayerHandle, { still?: boolean }>(function CardFlightLayer({ still = false }, ref) {
    const [flights, setFlights] = useState<Flight[]>([]);
    const root = useRef<View>(null);
    const nextId = useRef(1);

    useImperativeHandle(ref, () => ({
        fly({ from, to, render, size, duration = 650 }) {
            return new Promise<void>(resolve => {
                if (still || !from || !to || !root.current) { resolve(); return; }
                // Window coordinates → this layer's own, whatever sits above it
                // (a translucent status bar shifts the two apart on Android).
                root.current.measureInWindow((ox, oy) => {
                    const offX = Number.isFinite(ox) ? ox : 0;
                    const offY = Number.isFinite(oy) ? oy : 0;
                    const startX = from.x + from.width / 2 - size.width / 2 - offX;
                    const startY = from.y + from.height / 2 - size.height / 2 - offY;
                    const endX = to.x + to.width / 2 - size.width / 2 - offX;
                    const endY = to.y + to.height / 2 - size.height / 2 - offY;
                    const flight: Flight = {
                        id: nextId.current++,
                        x: startX,
                        y: startY,
                        width: size.width,
                        height: size.height,
                        progress: new Animated.Value(0),
                        dx: endX - startX,
                        dy: endY - startY,
                        endScale: Math.max(0.35, Math.min(1, to.width / size.width)),
                        render,
                    };
                    setFlights(prev => [...prev, flight]);
                    Animated.timing(flight.progress, {
                        toValue: 1,
                        duration,
                        easing: Easing.inOut(Easing.cubic),
                        useNativeDriver: true,
                    }).start(() => {
                        setFlights(prev => prev.filter(f => f.id !== flight.id));
                        resolve();
                    });
                });
            });
        },
    }));

    return (
        <View ref={root} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill}>
            {flights.map(f => (
                <Animated.View
                    key={f.id}
                    style={{
                        position: 'absolute',
                        left: f.x,
                        top: f.y,
                        width: f.width,
                        height: f.height,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: f.progress.interpolate({ inputRange: [0, 0.85, 1], outputRange: [1, 1, 0.2] }),
                        transform: [
                            { translateX: f.progress.interpolate({ inputRange: [0, 1], outputRange: [0, f.dx] }) },
                            // A slight lift at mid-flight so it arcs instead of sliding.
                            { translateY: f.progress.interpolate({ inputRange: [0, 0.5, 1], outputRange: [0, f.dy * 0.5 - 36, f.dy] }) },
                            { scale: f.progress.interpolate({ inputRange: [0, 1], outputRange: [1, f.endScale] }) },
                        ],
                    }}
                >
                    {f.render()}
                </Animated.View>
            ))}
        </View>
    );
});

export default CardFlightLayer;

/** The "+20" that flies from a button to the card's balance. */
export function Coin({ amount }: { amount: number }) {
    return (
        <View style={styles.coin}>
            <Text style={styles.coinText}>+{amount}</Text>
        </View>
    );
}

export const COIN_SIZE = { width: 46, height: 22 };

/** A pick's icon (or a gym's pin) in flight. */
export function FlyingIcon({ children }: { children: ReactNode }) {
    return <View style={styles.icon}>{children}</View>;
}

export const ICON_SIZE = { width: 34, height: 34 };

const styles = StyleSheet.create({
    coin: {
        width: COIN_SIZE.width,
        height: COIN_SIZE.height,
        borderRadius: 11,
        backgroundColor: GOLD,
        alignItems: 'center',
        justifyContent: 'center',
    },
    coinText: { color: '#0a0a0a', fontFamily: fontFamily.bold, fontWeight: '700', fontSize: 11, letterSpacing: 0.4 },
    icon: {
        width: ICON_SIZE.width,
        height: ICON_SIZE.height,
        borderRadius: 11,
        backgroundColor: 'rgba(232,210,0,0.12)',
        borderWidth: 1,
        borderColor: 'rgba(232,210,0,0.5)',
        alignItems: 'center',
        justifyContent: 'center',
    },
});
