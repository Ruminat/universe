package ru.shreklabs.universe

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import ru.shreklabs.universe.ui.UniverseApp
import ru.shreklabs.universe.ui.theme.UniverseTheme

class MainActivity : ComponentActivity() {
    private var model: UniverseModel? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (android.os.Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        setContent {
            val universe: UniverseModel = viewModel()
            model = universe
            UniverseTheme { UniverseApp(universe) }
        }
    }

    override fun onUserInteraction() {
        super.onUserInteraction()
        model?.vault?.activity()
    }

    override fun onStop() {
        super.onStop()
        model?.sync()
    }
}
