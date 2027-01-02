package com.xzmteam.erp

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.net.Uri
import androidx.core.content.FileProvider
import androidx.exifinterface.media.ExifInterface
import java.io.File

object Photos {
    /** Turns the picture the way the camera held it, since the shrunk copy loses the camera's turn note. */
    fun upright(file: File, bitmap: Bitmap): Bitmap {
        val turn = when (runCatching { ExifInterface(file.path).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }.getOrDefault(1)) {
            ExifInterface.ORIENTATION_ROTATE_90 -> 90f
            ExifInterface.ORIENTATION_ROTATE_180 -> 180f
            ExifInterface.ORIENTATION_ROTATE_270 -> 270f
            else -> return bitmap
        }
        return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, Matrix().apply { postRotate(turn) }, true)
    }

    /** The hosting takes 2 MB in one file, as JPEG, PNG or WebP; a little under, for the form around it. */
    const val MOST = 1_900_000L
    private const val LONGEST = 2400

    /** Longest side and quality, tried one after another until the file is under [MOST]. */
    val STEPS = listOf(2400 to 85, 1600 to 80, 1600 to 65, 1200 to 60, 900 to 50)

    /** [write] makes the file at a size and quality and says how big it came out; the first under [MOST] stays. */
    fun squeeze(from: Int = LONGEST, write: (side: Int, quality: Int) -> Long) {
        for ((side, quality) in STEPS.filter { it.first <= from }) if (write(side, quality) <= MOST) return
    }

    fun save(picture: Bitmap, to: File, from: Int = LONGEST) = squeeze(from) { side, quality ->
        val longest = maxOf(picture.width, picture.height)
        val out = if (longest > side) Bitmap.createScaledBitmap(picture, maxOf(1, picture.width * side / longest), maxOf(1, picture.height * side / longest), true) else picture
        to.outputStream().use { out.compress(Bitmap.CompressFormat.JPEG, quality, it) }
        to.length()
    }

    fun tooMuch(mime: String?, size: Long): Boolean = when {
        mime == null || !mime.startsWith("image/") -> false
        mime == "image/heic" || mime == "image/heif" -> true   // what many phones save now: the site can not read it
        mime == "image/jpeg" || mime == "image/png" || mime == "image/webp" -> size > MOST
        else -> false
    }

    /** A picture from the gallery that the site would refuse, as a smaller JPEG; null: it goes as it is. */
    fun light(c: Context, uri: Uri): Uri? {
        val mime = c.contentResolver.getType(uri)
        val size = c.contentResolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1
        if (!tooMuch(mime, size)) return null
        val dir = File(c.cacheDir, "camera").apply { mkdirs() }
        val copy = File.createTempFile("pick-", ".jpg", dir)
        c.contentResolver.openInputStream(uri)!!.use { i -> copy.outputStream().use { i.copyTo(it) } }
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(copy.path, bounds)
        var sample = 1
        while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= LONGEST) sample *= 2
        val bitmap = BitmapFactory.decodeFile(copy.path, BitmapFactory.Options().apply { inSampleSize = sample }) ?: run { copy.delete(); return null }
        val straight = if (mime?.startsWith("image/hei") == true) bitmap else upright(copy, bitmap)   // Android turns a HEIC itself
        save(straight, copy)
        return FileProvider.getUriForFile(c, "${c.packageName}.files", copy)
    }
}
