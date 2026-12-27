"use client";

import { useWorkspacePaths } from "@multica/core/paths";
import { Network } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { PanelLink, PanelList } from "../panel-nav";

/** The way into the dependency chains, its own row under the Views section. */
export function DependenciesLink({ pathname }: { pathname: string }) {
  const { t } = useT("layout");
  const href = useWorkspacePaths().dependencies();
  return (
    <PanelList className="mt-3">
      <PanelLink
        href={href}
        icon={<Network className="size-4 shrink-0" />}
        label={t(($) => $.nav.dependencies)}
        active={pathname === href}
      />
    </PanelList>
  );
}
