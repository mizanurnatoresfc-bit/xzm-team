package com.xzmteam.erp

/**
 * What a form of the site says while the camera stands before it. A phone short of memory closes the app meanwhile, and the page with it;
 * this goes into Android's own memory of the running app (onSaveInstanceState), never into a file, since it may be an ID or a NID.
 * The page writes and reads it itself (public/js/form-keep.js). No Android in here, so it is tested by itself.
 */
class Held {
    /** As it is now. */
    @Volatile var now = ""; private set

    /** As it was when the app was closed: given back once, and only to the page it came from. */
    @Volatile private var before = ""

    /** More than this Android may refuse to remember. */
    fun keep(json: String) { now = if (json.length <= 100_000) json else "" }

    fun back(saved: String?) { before = saved ?: "" }

    @Synchronized fun give(page: String): String {
        val mine = before
        if (mine.isEmpty() || pageOf(mine) != page) return ""
        before = ""
        now = mine   // until the page says something newer: the app may be closed again
        return mine
    }

    fun forget() { now = ""; before = "" }

    companion object {
        /** "page" stands first in what the page writes: {"page":"/id-requests/create", ...}. */
        fun pageOf(json: String): String? = Regex("""^\{"page":"((?:\\.|[^"\\])*)"""").find(json)?.groupValues?.get(1)?.replace("\\/", "/")?.replace("\\\"", "\"")
    }
}
