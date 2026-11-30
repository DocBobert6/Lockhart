import { BxIcon } from "@utils/bx-icon";
import { createButton, ButtonStyle, CE } from "@utils/html";
import { BaseGameBarAction } from "./base-action";
import { TouchLayoutEditorDialog } from "@modules/ui/dialog/touch-layout-editor-dialog";
import { t } from "@utils/translation";

export class TouchLayoutEditorAction extends BaseGameBarAction {
    $content: HTMLElement;

    constructor() {
        super();

        const $btn = createButton({
            style: ButtonStyle.GHOST,
            icon: BxIcon.MANAGE,
            title: t('edit-touch-layout'),
            onClick: this.onClick,
        });

        this.$content = CE('div', false, $btn);
    }

    onClick = (e: Event) => {
        super.onClick(e);
        TouchLayoutEditorDialog.getInstance().open();
    }
}
