import { BxIcon } from "@utils/bx-icon";
import { createButton, ButtonStyle } from "@utils/html";
import { BaseGameBarAction } from "./base-action";
import { t } from "@utils/translation";
import { SettingsDialog } from "@/modules/ui/dialog/settings-dialog";

/**
 * Lockhart Build 3.1 — settings in the GameBar.
 *
 * Mid-game, the site header (and its NCUS/settings button) is
 * gone by design, and the only in-stream entry point was a button
 * patched into Xbox's own HUD — patch-dependent and only visible
 * while the HUD is up. The script's own GameBar is always
 * available on demand, so settings lives here now too. This is
 * also what makes the haptics prefs (Settings → Device)
 * reachable mid-game.
 */
export class SettingsAction extends BaseGameBarAction {
    $content: HTMLElement;

    constructor() {
        super();

        this.$content = createButton({
            style: ButtonStyle.GHOST,
            icon: BxIcon.STREAM_SETTINGS,
            title: t('settings'),
            onClick: this.onClick,
        });
    }

    onClick = (e: Event) => {
        super.onClick(e);
        SettingsDialog.getInstance().show();
    }
}
