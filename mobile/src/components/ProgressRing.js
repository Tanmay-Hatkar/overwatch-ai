import { useEffect, useRef } from 'react'
import { Animated, View } from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { makeStyles } from '../theme'

const AnimatedCircle = Animated.createAnimatedComponent(Circle)

/**
 * A circular progress ring (ADR-0033): the Now card's countdown and each
 * weekly goal's count. The arc starts at 12 o'clock, runs clockwise, and
 * glides to a new value instead of jumping.
 *
 * Args (props):
 *   progress: 0..1, how much of the ring is filled (clamped).
 *   size: outer diameter in dp.
 *   stroke: ring thickness in dp.
 *   color: the arc's colour.
 *   trackColor: the unfilled ring's colour.
 *   duration: ms the arc takes to reach a new value; 0 to jump.
 *   children: shown in the middle (e.g. "52m left").
 *   accessibilityLabel: read instead of the drawing.
 *
 * Returns:
 *   A square view with the ring and the centred children.
 */
export default function ProgressRing({
  progress,
  size,
  stroke,
  color,
  trackColor,
  duration = 700,
  children,
  accessibilityLabel,
}) {
  const styles = useStyles()
  const target = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0))
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const value = useRef(new Animated.Value(duration > 0 ? 0 : target)).current

  useEffect(() => {
    if (duration <= 0) {
      value.setValue(target)
      return undefined
    }
    const animation = Animated.timing(value, { toValue: target, duration, useNativeDriver: false })
    animation.start()
    return () => animation.stop()
  }, [target, duration, value])

  const dashOffset = value.interpolate({ inputRange: [0, 1], outputRange: [circumference, 0] })
  const center = size / 2

  return (
    <View
      style={[styles.box, { width: size, height: size }]}
      accessible={!!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
    >
      <Svg width={size} height={size} style={styles.svg}>
        <Circle cx={center} cy={center} r={radius} stroke={trackColor} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={center}
          cy={center}
          r={radius}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeOpacity={target > 0 ? 1 : 0}
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${center} ${center})`}
        />
      </Svg>
      <View style={styles.center}>{children}</View>
    </View>
  )
}

const useStyles = makeStyles(() => ({
  box: { alignItems: 'center', justifyContent: 'center' },
  svg: { position: 'absolute', top: 0, left: 0 },
  center: { alignItems: 'center', justifyContent: 'center' },
}))
