import { useMagneticTilt } from './useMagneticTilt'

// Component form of useMagneticTilt for markup-only call sites:
// <Tilt as="article" className="card" max={10} glare={0.3}> … <h3 data-tilt-depth="0.6">…</h3> </Tilt>
export default function Tilt({ as: Tag = 'div', max, lift, scale, glare, magnet, depth, perspective, disabled, children, ...rest }) {
  const ref = useMagneticTilt({ max, lift, scale, glare, magnet, depth, perspective, disabled })
  return (
    <Tag ref={ref} {...rest}>
      {children}
    </Tag>
  )
}
