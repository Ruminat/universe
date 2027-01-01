import { describe, expect, it } from 'vitest'
import { pinOpenedCardIcon } from './card-appearance-icons'

const icons = [{ n: 'acorn' }, { n: 'airplane' }, { n: 'arrows-down-up' }]

describe('pinOpenedCardIcon', () => {
  it('puts the icon selected at open first without duplicating it', () => {
    expect(pinOpenedCardIcon(icons, 'arrows-down-up', '')).toEqual([
      { n: 'arrows-down-up' },
      { n: 'acorn' },
      { n: 'airplane' }
    ])
  })

  it('keeps search results unchanged', () => {
    expect(pinOpenedCardIcon(icons, 'arrows-down-up', 'air')).toEqual(icons)
  })

  it('leaves the list unchanged when nothing was selected at open', () => {
    expect(pinOpenedCardIcon(icons, undefined, '')).toEqual(icons)
  })
})
