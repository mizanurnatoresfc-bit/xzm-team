package com.xzmteam.erp

/** Questions that can only be put one after another ([put] shows one): each gets its own answer, in the order asked. No Android in here, so it is tested by itself. */
class Turns<Q, A>(private val put: (Q) -> Unit) {
    private val waiting = ArrayDeque<Pair<Q, (A) -> Unit>>()

    fun ask(question: Q, then: (A) -> Unit) {
        waiting.addLast(question to then)
        if (waiting.size == 1) put(question)
    }

    /** The first one's answer; what it does may ask again. */
    fun answered(a: A) {
        val done = waiting.firstOrNull() ?: return
        waiting.removeFirst()
        waiting.firstOrNull()?.let { put(it.first) }
        done.second(a)
    }
}
