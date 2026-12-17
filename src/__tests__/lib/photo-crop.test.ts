import { adjust, gesture, INITIAL, inspectPhoto, layout } from '@/lib/photo-crop'

describe('crop geometry', () => {
  it.each([{ width: 600, height: 200 }, { width: 200, height: 600 }])('bounds pan and focal zoom for %j', size => {
    const panned = adjust(size, INITIAL, .5, INITIAL, { x: 5, y: -5 })
    expect(panned.zoom).toBe(1)
    const rect = layout(size, 1)
    expect(Math.abs(panned.x)).toBe((rect.width-1)/2)
    expect(Math.abs(panned.y)).toBe((rect.height-1)/2)
    const from = gesture([{ x: .1, y: 0 }, { x: .3, y: 0 }])
    const to = gesture([{ x: 0, y: 0 }, { x: .4, y: 0 }])
    const pinch = adjust(size, INITIAL, to.distance/from.distance, from, to)
    expect(pinch.x).toBeCloseTo(-.2)
    expect(pinch.zoom).toBeCloseTo(2)
    expect(adjust(size, pinch, 50, from, to).zoom).toBe(6)
  })

  it('bounds actual file dimensions independently from the extension', () => {
    const png = new Uint8Array(60)
    const data = new DataView(png.buffer)
    data.setUint32(0, 0x89504e47)
    data.setUint32(12, 0x49484452)
    data.setUint32(16, 8064)
    data.setUint32(20, 6048)
    expect(inspectPhoto(png)).toBe(true)
    data.setUint32(20, 10000)
    expect(inspectPhoto(png)).toBe(false)
    expect(inspectPhoto(new Uint8Array(90))).toBe(false)
  })
})

