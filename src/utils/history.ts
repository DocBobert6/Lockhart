import { BxEvent } from "@utils/bx-event";
import { LoadingScreen } from "@modules/loading-screen";
import { BxEventBus } from "./bx-event-bus";
import { NavigationDialogManager } from "@/modules/ui/dialog/navigation-dialog";
import { HeaderSection } from "@/modules/ui/header";

export function patchHistoryMethod(type: 'pushState' | 'replaceState') {
    const orig = window.history[type];

    return function(...args: any[]) {
        BxEvent.dispatch(window, BxEvent.POPSTATE, {
            arguments: args,
        });

        // @ts-ignore
        return orig.apply(this, arguments);
    };
};


export function onHistoryChanged(e: PopStateEvent) {
    // @ts-ignore
    if (e && e.arguments && e.arguments[0] && e.arguments[0].origin === 'lockhart') {
        return;
    }

    // Hide Navigation dialog
    NavigationDialogManager.getInstance().hide();

    // In-app navigation rebuilds the header (Build 3.2): a
    // re-mounted header drops the script's appended buttons
    // wrapper, and the mount-only useEffect does not re-fire —
    // so re-check (and re-append) on every history change.
    // checkHeader() is idempotent when already attached.
    HeaderSection.getInstance().checkHeader('history');

    LoadingScreen.reset();
    BxEventBus.Stream.emit('state.stopped', {});
}
