import { parsePhoneNumberFromString } from 'libphonenumber-js/min'

export function parsePhone(input: string) {
  const raw = input.trim().replace(/\p{Zs}/gu, ' ')
  if (!/^\+[1-9][\d ().-]*$/.test(raw)) return null
  const full = raw.replace(/[ ().-]/g, '')
  const phone = parsePhoneNumberFromString(raw, { extract: false })
  if (!phone?.isPossible() || phone.number.length > 16) return null

  const result = { full, digits: full.slice(1), national: phone.nationalNumber }
  if (full === phone.number) return result

  const localInput = full.slice(phone.countryCallingCode.length + 1)
  if (localInput === phone.formatNational().replace(/\D/g, '')) return result

  // Some numbering plans accept a local prefix even when the formatter omits it.
  if (!phone.country || !phone.isValid()) return null
  const local = parsePhoneNumberFromString(localInput, {
    defaultCountry: phone.country,
    extract: false
  })
  if (local?.number !== phone.number) return null
  return result
}
