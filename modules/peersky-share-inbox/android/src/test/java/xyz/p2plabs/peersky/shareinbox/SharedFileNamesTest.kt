package xyz.p2plabs.peersky.shareinbox

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedFileNamesTest {
  @Test
  fun keepsOnlyTheLastPartOfAPath() {
    assertEquals("passwd", SharedFileNames.clean("../../etc/passwd"))
    assertEquals("photo.jpg", SharedFileNames.clean("C:\\Users\\sam\\photo.jpg"))
    assertEquals("report.pdf", SharedFileNames.clean("folder/report.pdf/"))
    assertEquals("", SharedFileNames.clean(".."))
    assertEquals("", SharedFileNames.clean(null))
  }

  @Test
  fun dropsWhatCouldHideOrTurnTheName() {
    val turned = "invoice" + String(Character.toChars(0x202e)) + "fdp.exe"
    assertEquals("invoicefdp.exe", SharedFileNames.clean(turned))
    assertEquals("ab.txt", SharedFileNames.clean("a\u0000b\u0007.txt"))
    assertEquals("hidden", SharedFileNames.clean(".hidden"))
    assertEquals("a_b_.pdf", SharedFileNames.clean("a:b?.pdf"))
    assertEquals("Trip notes.pdf", SharedFileNames.clean("  Trip \t notes.pdf  "))
  }

  @Test
  fun shortensALongNameAndKeepsItsExtension() {
    val name = SharedFileNames.clean("a".repeat(300) + ".pdf")
    assertEquals(SharedFileNames.MAX_NAME_LENGTH, name.length)
    assertTrue(name.endsWith(".pdf"))
  }

  @Test
  fun addsAnExtensionForTheTypeWhenThereIsNone() {
    assertEquals("photo.jpg", SharedFileNames.withExtension("photo", "jpg"))
    assertEquals("file.pdf", SharedFileNames.withExtension("", "pdf"))
    assertEquals("report.pdf", SharedFileNames.withExtension("report.pdf", "txt"))
    assertEquals("notes", SharedFileNames.withExtension("notes", null))
  }

  @Test
  fun takesOnlyABatchIdItMade() {
    assertTrue(SharedFileNames.isBatchId("0f8fad5b-d9cb-469f-a165-70867728950e"))
    assertFalse(SharedFileNames.isBatchId("../0f8fad5b-d9cb-469f-a165-70867728950e"))
    assertFalse(SharedFileNames.isBatchId("0F8FAD5B-D9CB-469F-A165-70867728950E"))
    assertFalse(SharedFileNames.isBatchId(null))
  }
}
