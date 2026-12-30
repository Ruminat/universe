package ru.shreklabs.universe.ui

import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import java.time.LocalDate
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import ru.shreklabs.universe.BuildConfig
import ru.shreklabs.universe.R
import ru.shreklabs.universe.UniverseModel
import ru.shreklabs.universe.data.Page
import ru.shreklabs.universe.ui.theme.Palette

@Composable
fun UniverseApp(model: UniverseModel) {
    CompositionLocalProvider(LocalUniverse provides model) {
        val context = LocalContext.current
        val sensitive =
            model.vault.data != null || model.vault.showKey || model.vault.sensitiveInput
        DisposableEffect(sensitive) {
            val window = (context as? android.app.Activity)?.window
            if (sensitive) window?.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            onDispose {
                if (sensitive)
                    window?.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
        val localPermission =
            rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted
                ->
                if (granted) {
                    model.refresh()
                }
            }
        LaunchedEffect(model.connection.server) {
            if (
                BuildConfig.DEBUG &&
                    Build.VERSION.SDK_INT >= 37 &&
                    java.net.URI(model.connection.server).host == "10.0.2.2" &&
                    context.checkSelfPermission("android.permission.ACCESS_LOCAL_NETWORK") !=
                        PackageManager.PERMISSION_GRANTED
            ) {
                localPermission.launch("android.permission.ACCESS_LOCAL_NETWORK")
            }
        }
        val drawer = rememberDrawerState(DrawerValue.Closed)
        val pageStates = key(model.connectionVersion) { rememberSaveableStateHolder() }
        val scope = rememberCoroutineScope()
        var searching by rememberSaveable { mutableStateOf(false) }
        var settings by rememberSaveable { mutableStateOf(false) }
        var today by remember { mutableStateOf(LocalDate.now().toString()) }
        val lifecycle = LocalLifecycleOwner.current
        LaunchedEffect(lifecycle, model.connection) {
            lifecycle.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                while (true) {
                    model.refresh()
                    model.vault.checkExpiry()
                    today = LocalDate.now().toString()
                    delay(60_000)
                }
            }
        }
        LaunchedEffect(model.vault) {
            while (true) {
                delay(5000)
                model.vault.checkExpiry()
            }
        }
        BackHandler(drawer.isOpen) { scope.launch { drawer.close() } }
        BackHandler(!drawer.isOpen && model.page != Page.General && !searching && !settings) {
            model.navigate(Page.General)
        }
        Box(Modifier.fillMaxSize().background(Palette.panel).safeDrawingPadding()) {
            ModalNavigationDrawer(
                drawerState = drawer,
                scrimColor = Color.Black.copy(alpha = .55f),
                drawerContent = {
                    AppDrawerSheet(
                        currentPage = model.page,
                        onSelectPage = { page ->
                            model.navigate(page)
                            scope.launch { drawer.close() }
                        },
                        onClose = { scope.launch { drawer.close() } },
                        onOpenSettings = {
                            scope.launch { drawer.close() }
                            settings = true
                        },
                    )
                },
            ) {
                Column(Modifier.fillMaxSize().background(Palette.bg)) {
                    AppTopBar(
                        onOpenDrawer = { scope.launch { drawer.open() } },
                        onGoHome = { model.navigate(Page.General) },
                        onOpenSearch = { searching = true },
                    )
                    HorizontalDivider(color = Palette.border, thickness = 1.dp)
                    AppPageContent(
                        model = model,
                        today = today,
                        pageStates = pageStates,
                        onOpenSettings = { settings = true },
                        modifier = Modifier.weight(1f),
                    )
                    HorizontalDivider(color = Palette.border, thickness = 1.dp)
                    AppStatusBar(model = model, onOpenSettings = { settings = true })
                }
            }
        }
        key(model.connectionVersion) {
            if (searching) SearchDialog { searching = false }
        }
        if (settings) ConnectionDialog { settings = false }
    }
}

@Composable
private fun AppDrawerSheet(
    currentPage: Page,
    onSelectPage: (Page) -> Unit,
    onClose: () -> Unit,
    onOpenSettings: () -> Unit,
) {
    ModalDrawerSheet(
        Modifier.width(320.dp).fillMaxHeight(),
        drawerShape = RectangleShape,
        drawerContainerColor = Palette.panel,
    ) {
        Row(
            Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Label(
                "Навигация",
                18,
                Palette.bright,
                FontWeight.SemiBold,
                Modifier.weight(1f).padding(start = 12.dp),
            )
            IconButton("close", "Закрыть навигацию", onClose)
        }
        Column(
            Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Page.entries.forEach { page ->
                Row(
                    Modifier.fillMaxWidth()
                        .background(
                            if (currentPage == page) Palette.focus.copy(alpha = .14f)
                            else Color.Transparent,
                            RoundedCornerShape(8.dp),
                        )
                        .clickable(role = Role.Button) { onSelectPage(page) }
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Glyph(
                        page.icon,
                        22,
                        if (currentPage == page) Palette.focus else Palette.muted,
                    )
                    Column {
                        Label(
                            page.name,
                            17,
                            if (currentPage == page) Palette.focus else Palette.bright,
                            FontWeight.Medium,
                        )
                        Label(page.description, 13, Palette.muted)
                    }
                }
            }
        }
        SmallButton("Подключение", onOpenSettings)
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun AppTopBar(
    onOpenDrawer: () -> Unit,
    onGoHome: () -> Unit,
    onOpenSearch: () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth()
            .background(Palette.panel)
            .height(56.dp)
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        IconButton("menu", "Открыть навигацию", onOpenDrawer)
        Row(
            Modifier.clickable(role = Role.Button, onClick = onGoHome)
                .height(44.dp)
                .padding(horizontal = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Image(
                painterResource(R.drawable.ic_launcher_foreground),
                "",
                Modifier.size(24.dp),
            )
            Label("База", 16, Palette.bright, FontWeight.SemiBold)
        }
        Spacer(Modifier.weight(1f))
        IconButton("search", "Поиск по сайту", onOpenSearch)
    }
}

@Composable
private fun AppStatusBar(model: UniverseModel, onOpenSettings: () -> Unit) {
    Row(
        Modifier.fillMaxWidth()
            .background(Palette.panel)
            .height(24.dp)
            .clickable { if (!model.canConnect) onOpenSettings() else model.refresh() }
            .padding(horizontal = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            Modifier.size(7.dp)
                .background(
                    Palette.tone(if (model.state.offline) "orange" else "teal"),
                    RoundedCornerShape(50),
                ),
        )
        Label(
            if (!model.canConnect) "Нужен вход" else model.contentError.ifEmpty { model.state.status },
            12,
            Palette.muted,
            maxLines = 1,
        )
    }
}
