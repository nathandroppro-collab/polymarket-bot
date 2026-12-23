//! Notifications du système pour les alertes. Elles partent d'ici et non de l'interface : elles
//! arrivent même si la fenêtre est réduite.

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::App;

pub async fn watch(handle: AppHandle) {
    let start = handle.state::<App>().engine.alerts(0);
    let mut rank = start.rank();
    // Un déclenchement est complété plus tard : seul son numéro dit s'il est nouveau.
    let mut last = start.fired.last().map_or(0, |f| f.id);
    loop {
        let page = handle.state::<App>().engine.next_alerts(rank).await;
        rank = page.rank();
        for f in page.fired.iter().filter(|f| f.id > last) {
            if f.desktop {
                let shown = handle
                    .notification()
                    .builder()
                    .title(&f.name)
                    .body(f.summary());
                if let Err(e) = shown.show() {
                    eprintln!("Notification refusée par le système : {e}");
                }
            }
        }
        last = page.fired.iter().map(|f| f.id).fold(last, u64::max);
    }
}
