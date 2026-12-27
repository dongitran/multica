"use client";

import { useWorkspacePaths } from "@multica/core/paths";
import { Network } from "@multica/ui/icons";
import { useT } from "../../i18n";
import { PanelLink } from "../panel-nav";

/** The way into the dependency chains, a row of the Views list. */
export function DependenciesLink({ pathname }: { pathname: string }) {
  const { t } = useT("layout");
  const href = useWorkspacePaths().dependencies();
  return (
    <PanelLink
      href={href}
      icon={<Network />}
      label={t(($) => $.nav.dependencies)}
      active={pathname === href}
    />
  );
}
