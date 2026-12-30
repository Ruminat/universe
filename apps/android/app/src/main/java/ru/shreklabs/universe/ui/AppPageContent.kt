@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package ru.shreklabs.universe.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import ru.shreklabs.universe.UniverseModel
import ru.shreklabs.universe.data.Page
import ru.shreklabs.universe.data.Section
import ru.shreklabs.universe.data.foldKeys
import ru.shreklabs.universe.data.sections
import ru.shreklabs.universe.ui.theme.Palette

@Composable
internal fun AppPageContent(
    model: UniverseModel,
    today: String,
    pageStates: SaveableStateHolder,
    onOpenSettings: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val page = model.page
    val loaded = model.pageContent(page)
    val pageReady = loaded != null
    val content = loaded ?: model.content
    val version = model.connectionVersion
    val sections =
        when {
            pageReady -> content.sections(page, today)
            page == Page.General && model.connection.token.isNotEmpty() ->
                listOf(Section("secrets", "Секреты", tone = "red"))
            else -> emptyList()
        }
    pageStates.SaveableStateProvider(page.name) {
        val list = rememberLazyListState()
        LaunchedEffect(model.target, model.revealVersion, pageReady) {
            val id = model.target?.folds?.firstOrNull() ?: return@LaunchedEffect
            val index = sections.indexOfFirst { it.id == id }
            if (index >= 0) list.scrollToItem(index + 1)
        }
        LazyColumn(
            state = list,
            modifier = modifier,
            contentPadding = PaddingValues(bottom = 80.dp),
        ) {
            item(key = "heading") {
                FlowRow(
                    Modifier.fillMaxWidth()
                        .padding(start = 16.dp, end = 16.dp, top = 24.dp, bottom = 16.dp),
                    itemVerticalAlignment = Alignment.CenterVertically,
                ) {
                    Label(
                        page.name,
                        22,
                        Palette.bright,
                        FontWeight.SemiBold,
                        Modifier.weight(1f).semantics { heading() },
                    )
                    if (pageReady && sections.isNotEmpty()) {
                        SmallButton(
                            "Свернуть всё",
                            { model.setFolds(content.foldKeys(page).associateWith { false }) },
                        )
                        SmallButton(
                            "Развернуть всё",
                            { model.setFolds(content.foldKeys(page).associateWith { true }) },
                        )
                    }
                }
            }
            if (!pageReady) {
                item(key = "content-status") {
                    Column(
                        Modifier.padding(horizontal = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        val needsLogin = !model.canConnect || model.contentError == "Нужен вход"
                        Label(
                            if (needsLogin) "Войди по почте, чтобы открыть данные"
                            else model.contentError.ifEmpty { "Загружаю данные…" },
                            14,
                            Palette.muted,
                        )
                        if (needsLogin) SmallButton("Подключение", onOpenSettings, Palette.focus)
                        else if (model.contentError.isNotEmpty())
                            SmallButton("Повторить", model::refresh, Palette.focus)
                    }
                }
            }
            if (pageReady && sections.isEmpty()) {
                item(key = "content-empty") {
                    Label(
                        "Записей пока нет.",
                        14,
                        Palette.muted,
                        modifier = Modifier.padding(horizontal = 16.dp),
                    )
                }
            }
            itemsIndexed(sections, key = { _, item -> item.id }) { index, section ->
                if (model.connectionVersion != version) return@itemsIndexed
                Column(Modifier.padding(horizontal = 12.dp).padding(bottom = 12.dp)) {
                    if (section.heading.isNotEmpty()) {
                        Label(
                            section.heading,
                            14,
                            Palette.muted,
                            FontWeight.Medium,
                            Modifier.semantics { heading() }
                                .padding(bottom = 10.dp, top = if (index > 0) 12.dp else 0.dp),
                        )
                    }
                    Mark(section.id) {
                        when {
                            section.id == "secrets" -> VaultCard()
                            section.id == "phrasebook" ->
                                Fold(section) { Phrasebook(content.phrasebook) }
                            page == Page.Catalog -> CatalogCard(section)
                            page == Page.Travel ->
                                TripCard(section, requireNotNull(section.record), today)
                            else -> Fold(section) { WidgetBody(section.id, content) }
                        }
                    }
                }
            }
        }
    }
}
