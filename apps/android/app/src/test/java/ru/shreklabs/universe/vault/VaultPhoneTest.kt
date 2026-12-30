package ru.shreklabs.universe.vault

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VaultPhoneTest {
    @Test
    fun providesTheThreeCopyValues() {
        assertEquals(
            VaultPhone("+9710551425390", "9710551425390", "551425390"),
            parseVaultPhone("+971\u00a0055 142 5390"),
        )
    }

    @Test
    fun omitsDialingPrefixesAndKeepsSignificantZeros() {
        assertEquals("9123456789", parseVaultPhone("+7 8 912 345 6789")?.national)
        assertEquals("2079460018", parseVaultPhone("+44 20 7946 0018")?.national)
        assertEquals("11961234567", parseVaultPhone("+55 011 96123-4567")?.national)
        assertEquals("066982", parseVaultPhone("+39 06 6982")?.national)
    }

    @Test
    fun rejectsRepeatedLocalPrefix() {
        assertNull(parseVaultPhone("+971 00 55 142 5390"))
    }
}
