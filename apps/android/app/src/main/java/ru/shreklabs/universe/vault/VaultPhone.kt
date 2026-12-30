package ru.shreklabs.universe.vault

import com.google.i18n.phonenumbers.NumberParseException
import com.google.i18n.phonenumbers.PhoneNumberUtil
import com.google.i18n.phonenumbers.PhoneNumberUtil.PhoneNumberFormat

internal data class VaultPhone(val full: String, val digits: String, val national: String)

private val phoneCharacters = Regex("""\+[1-9][0-9\p{Zs}().-]*""")

internal fun parseVaultPhone(value: String): VaultPhone? {
    val raw = value.trim()
    if (!phoneCharacters.matches(raw)) return null
    val digits = raw.filter { it in '0'..'9' }
    val full = "+$digits"
    val util = PhoneNumberUtil.getInstance()
    return try {
        val phone = util.parse(full, null)
        if (!util.isPossibleNumber(phone)) return null
        val canonical = util.format(phone, PhoneNumberFormat.E164)
        if (canonical.length > 16) return null
        val result = VaultPhone(full, digits, util.getNationalSignificantNumber(phone))
        if (full == canonical) return result

        val localInput = digits.drop(phone.countryCode.toString().length)
        val formattedNational = util.format(phone, PhoneNumberFormat.NATIONAL).filter { it in '0'..'9' }
        if (localInput == formattedNational) return result

        val region = util.getRegionCodeForNumber(phone) ?: return null
        if (!util.isValidNumber(phone)) return null
        val local = util.parse(localInput, region)
        if (util.format(local, PhoneNumberFormat.E164) == canonical) result else null
    } catch (_: NumberParseException) {
        null
    }
}
