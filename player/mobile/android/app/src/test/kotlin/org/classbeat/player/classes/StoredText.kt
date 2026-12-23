package org.classbeat.player.classes

/** The stored text of a class, for the tests that compare it; null when it is not given. */
fun ClassCache.document(id: String): String? = whole(id)?.text
