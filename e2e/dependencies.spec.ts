import { test, expect } from "@playwright/test";
import { createTestApi, loginAsDefault } from "./helpers";

test("user can follow a chain of waiting tasks and watch it advance", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const api = await createTestApi();
  try {
    const slug = await loginAsDefault(page);
    const schema = await api.createIssue("Design the data model", { status: "done" });
    const service = await api.createIssue("Build the booking API", {
      status: "in_progress",
      blocked_by: [schema.id],
    });
    const screens = await api.createIssue("Build the web screens", {
      status: "todo",
      blocked_by: [service.id],
    });
    const mobile = await api.createIssue("Build the mobile screens", {
      status: "todo",
      blocked_by: [service.id],
    });
    const release = await api.createIssue("Run the release checks", {
      status: "todo",
      blocked_by: [screens.id, mobile.id],
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("link", { name: "Dependencies", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${slug}/dependencies$`));
    await expect(page.getByRole("heading", { name: `Starts at ${schema.identifier}` })).toBeVisible();

    const card = (issue: { identifier: string }) => page.getByTestId(`dependency-task-${issue.identifier}`);
    await expect(card(schema)).toHaveAttribute("data-state", "done");
    await expect(card(screens)).toHaveAttribute("data-state", "waiting");
    await expect(card(release).getByText("Waiting for 2 tasks")).toBeVisible();

    // Blockers sit above what they hold up.
    const top = async (issue: { identifier: string }) => (await card(issue).boundingBox())?.y ?? 0;
    expect(await top(schema)).toBeLessThan(await top(service));
    expect(await top(service)).toBeLessThan(await top(screens));
    expect(await top(screens)).toBeLessThan(await top(release));
    await page.screenshot({ path: testInfo.outputPath("dependencies.png"), animations: "disabled" });

    // Finishing a blocker frees the tasks behind it without a reload.
    await api.updateIssue(service.id, { status: "done" });
    await expect(card(screens)).toHaveAttribute("data-state", "ready");
    await expect(card(mobile)).toHaveAttribute("data-state", "ready");
    await expect(card(release)).toHaveAttribute("data-state", "waiting");
    await page.screenshot({ path: testInfo.outputPath("dependencies-advanced.png"), animations: "disabled" });

    await card(screens).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/issues/${screens.identifier}$`));
  } finally {
    await api.cleanup();
  }
});
