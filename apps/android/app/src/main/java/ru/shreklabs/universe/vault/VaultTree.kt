package ru.shreklabs.universe.vault

import org.json.JSONArray
import org.json.JSONObject
import ru.shreklabs.universe.data.deepCopy
import ru.shreklabs.universe.data.objects
import ru.shreklabs.universe.data.str

data class VaultMerge(val data: JSONObject, val conflicts: List<String>)

object VaultTree {
    fun countSecrets(items: JSONArray): Int = items.objects().sumOf { node ->
        node.optJSONArray("items")?.let(::countSecrets) ?: 1
    }

    fun includeGroup(items: JSONArray, id: String?, source: JSONArray) {
        if (id == null || find(items, id) != null) return
        val entry = index(source)[id] ?: return
        if (!entry.node.has("items")) return
        includeGroup(items, entry.parent, source)
        insert(items, entry.parent, entry.node.deepCopy().put("items", JSONArray()))
    }

    fun update(items: JSONArray, group: String?, node: JSONObject) {
        val target = group?.let { find(items, it)?.optJSONArray("items") } ?: items
        for (i in 0 until target.length()) {
            if (target.getJSONObject(i).str("id") == node.str("id")) {
                target.put(i, node)
                return
            }
        }
        detach(items, node.str("id"))
        target.put(node)
    }

    private fun equal(a: Any?, b: Any?): Boolean =
        when {
            a is JSONObject && b is JSONObject -> {
                val keys = a.keys().asSequence().toSet()
                keys == b.keys().asSequence().toSet() && keys.all { equal(a.opt(it), b.opt(it)) }
            }
            a is JSONArray && b is JSONArray ->
                a.length() == b.length() && (0 until a.length()).all { equal(a.opt(it), b.opt(it)) }
            else -> a == b
        }

    private data class Entry(val node: JSONObject, val parent: String?)

    private fun index(items: JSONArray): Map<String, Entry> {
        val result = linkedMapOf<String, Entry>()
        fun walk(nodes: JSONArray, parent: String?) {
            for (node in nodes.objects()) {
                result[node.str("id")] = Entry(node, parent)
                node.optJSONArray("items")?.let { walk(it, node.str("id")) }
            }
        }
        walk(items, null)
        return result
    }

    private fun own(entry: Entry): JSONObject = entry.node.deepCopy().also { it.remove("items") }

    fun merge(
        base: JSONObject,
        draft: JSONObject,
        fresh: JSONObject,
        overwrite: Boolean = false,
    ): VaultMerge {
        if (equal(base, fresh)) return VaultMerge(draft.deepCopy(), emptyList())
        if (equal(base, draft)) return VaultMerge(fresh.deepCopy(), emptyList())
        val b = index(base.getJSONArray("items"))
        val d = index(draft.getJSONArray("items"))
        val f = index(fresh.getJSONArray("items"))
        val nodes = linkedMapOf<String, JSONObject>()
        val parents = mutableMapOf<String, String?>()
        val conflicts = linkedSetOf<String>()
        fun changed(a: Entry, previous: Entry) =
            a.parent != previous.parent || !equal(own(a), own(previous))
        fun choose(before: Any?, local: Any?, remote: Any?, label: String): Any? {
            if (equal(local, before)) return remote
            if (equal(remote, before) || equal(local, remote)) return local
            conflicts.add(label)
            return if (overwrite) local else remote
        }
        for (id in b.keys + d.keys + f.keys) {
            val before = b[id]
            val local = d[id]
            val remote = f[id]
            val label = (local ?: remote ?: before)!!.node.str("name")
            val picked: Entry? =
                when {
                    before == null -> {
                        if (local != null && remote != null && changed(local, remote))
                            conflicts.add(label)
                        if (overwrite) local ?: remote else remote ?: local
                    }
                    local == null -> {
                        if (remote != null && changed(remote, before)) {
                            conflicts.add(label)
                            if (overwrite) null else remote
                        } else null
                    }
                    remote == null -> {
                        if (changed(local, before)) {
                            conflicts.add(label)
                            if (overwrite) local else null
                        } else null
                    }
                    else -> {
                        val merged = JSONObject()
                        val keys =
                            (before.node.keys().asSequence().toSet() +
                                local.node.keys().asSequence().toSet() +
                                remote.node.keys().asSequence().toSet()) - "items"
                        for (field in keys) {
                            val value =
                                choose(
                                    before.node.opt(field),
                                    local.node.opt(field),
                                    remote.node.opt(field),
                                    label,
                                )
                            if (value != null) merged.put(field, value)
                        }
                        if (remote.node.has("items")) merged.put("items", JSONArray())
                        val parent =
                            choose(before.parent, local.parent, remote.parent, label) as? String
                        Entry(merged, parent)
                    }
                }
            if (picked != null) {
                nodes[id] =
                    picked.node.deepCopy().also {
                        if (it.has("items")) it.put("items", JSONArray())
                    }
                parents[id] = picked.parent
            }
        }
        for (id in nodes.keys) {
            var parent = parents[id]
            val visited = mutableSetOf(id)
            while (
                parent != null &&
                    (!nodes.containsKey(parent) || !nodes.getValue(parent).has("items"))
            ) {
                if (!visited.add(parent)) {
                    parent = null
                    break
                }
                parent = f[parent]?.parent ?: d[parent]?.parent ?: b[parent]?.parent
            }
            parents[id] = parent
        }
        for (id in nodes.keys) {
            val visited = mutableSetOf(id)
            var parent = parents[id]
            while (parent != null) {
                if (!visited.add(parent)) {
                    conflicts.add("вложенность групп")
                    parents[id] = null
                    break
                }
                parent = parents[parent]
            }
        }
        val root = JSONArray()
        for (parent in
            listOf<String?>(null) + nodes.keys.filter { nodes.getValue(it).has("items") }) {
            val members = nodes.keys.filter { parents[it] == parent }.toSet()
            fun order(source: Map<String, Entry>) =
                source.filter { it.value.parent == parent && it.key in members }.keys.toList()
            val baseOrder = order(b)
            val localOrder = order(d)
            val remoteOrder = order(f)
            val common =
                baseOrder.toSet().intersect(localOrder.toSet()).intersect(remoteOrder.toSet())
            val localChanged =
                localOrder.filter { it in common } != baseOrder.filter { it in common }
            val remoteChanged =
                remoteOrder.filter { it in common } != baseOrder.filter { it in common }
            val divergent =
                localChanged &&
                    remoteChanged &&
                    localOrder.filter { it in common } != remoteOrder.filter { it in common }
            if (divergent)
                conflicts.add("порядок: ${parent?.let { nodes[it]?.str("name") } ?: "без группы"}")
            val preferred =
                if (localChanged && (!divergent || overwrite)) localOrder else remoteOrder
            val ordered = (preferred + remoteOrder + localOrder + members).distinct()
            val target = parent?.let { nodes.getValue(it).getJSONArray("items") } ?: root
            ordered.forEach { target.put(nodes.getValue(it)) }
        }
        return VaultMerge(fresh.deepCopy().put("items", root), conflicts.toList())
    }

    fun find(items: JSONArray, id: String): JSONObject? {
        for (node in items.objects()) {
            if (node.str("id") == id) return node
            node
                .optJSONArray("items")
                ?.let { find(it, id) }
                ?.let {
                    return it
                }
        }
        return null
    }

    fun dissolveGroup(items: JSONArray, id: String): Boolean {
        for (i in 0 until items.length()) {
            val group = items.getJSONObject(i)
            val children = group.optJSONArray("items") ?: continue
            if (group.str("id") == id) {
                val following = (i + 1 until items.length()).map(items::get)
                while (items.length() > i) items.remove(items.length() - 1)
                children.objects().forEach { items.put(it) }
                following.forEach { items.put(it) }
                return true
            }
            if (dissolveGroup(children, id)) return true
        }
        return false
    }

    fun detach(items: JSONArray, id: String): JSONObject? {
        for (i in 0 until items.length()) {
            val node = items.getJSONObject(i)
            if (node.str("id") == id) {
                items.remove(i)
                return node
            }
            node
                .optJSONArray("items")
                ?.let { detach(it, id) }
                ?.let {
                    return it
                }
        }
        return null
    }

    fun insert(items: JSONArray, group: String?, node: JSONObject) {
        val target = group?.let { find(items, it)?.optJSONArray("items") } ?: items
        target.put(node)
    }

    fun groups(items: JSONArray, prefix: String = ""): List<Pair<String, String>> =
        items
            .objects()
            .filter { it.has("items") }
            .flatMap { node ->
                val name = prefix + node.str("name")
                listOf(node.str("id") to name) + groups(node.getJSONArray("items"), "$name / ")
            }
}
