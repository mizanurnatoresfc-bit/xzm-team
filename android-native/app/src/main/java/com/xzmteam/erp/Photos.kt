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

    /** The site takes pictures up to 4 MB, as JPEG, PNG or WebP. */
    private const val HEAVY = 3L * 1024 * 1024
    private const val LONGEST = 2400

    fun tooMuch(mime: String?, size: Long): Boolean = when {
        mime == null || !mime.startsWith("image/") -> false
        mime == "image/heic" || mime == "image/heif" -> true   // what many phones save now: the site can not read it
        mime == "image/jpeg" || mime == "image/png" || mime == "image/webp" -> size > HEAVY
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
        val longest = maxOf(straight.width, straight.height)
        val out = if (longest > LONGEST) Bitmap.createScaledBitmap(straight, straight.width * LONGEST / longest, straight.height * LONGEST / longest, true) else straight
        copy.outputStream().use { out.compress(Bitmap.CompressFormat.JPEG, 85, it) }
        return FileProvider.getUriForFile(c, "${c.packageName}.files", copy)
    }
}
