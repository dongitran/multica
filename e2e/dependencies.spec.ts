import { test, expect } from "@playwright/test";
import { createTestApi, loginAsDefault } from "./helpers";

test("user can follow all waiting tasks on one diagram and watch them advance", async ({ page }, testInfo) => {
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
    // Unrelated to the rest.
    const provider = await api.createIssue("Choose a payment provider", { status: "todo" });
    const invoices = await api.createIssue("Send the first invoices", {
      status: "todo",
      blocked_by: [provider.id],
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    // The way in sits among the views, below Subscribed and above All views.
    const row = (name: RegExp) => page.getByRole("link", { name }).first();
    const rowTop = async (name: RegExp) => (await row(name).boundingBox())?.y ?? 0;
    await expect(row(/^Dependencies$/)).toBeVisible();
    expect(await rowTop(/^Subscribed/)).toBeLessThan(await rowTop(/^Dependencies$/));
    expect(await rowTop(/^Dependencies$/)).toBeLessThan(await rowTop(/^All views/));
    await row(/^Dependencies$/).click();
    await expect(page).toHaveURL(new RegExp(`/${slug}/dependencies$`));

    const card = (issue: { identifier: string }) => page.getByTestId(`dependency-task-${issue.identifier}`);
    const top = async (issue: { identifier: string }) => (await card(issue).boundingBox())?.y ?? 0;
    await expect(card(screens)).toHaveAttribute("data-state", "waiting");
    await expect(card(invoices)).toHaveAttribute("data-state", "waiting");
    // What no longer waits for anything shares the first row, related or not.
    await expect.poll(async () => (await top(service)) - (await top(provider))).toBe(0);
    await expect(card(release).getByText("Waiting for 2 tasks")).toBeVisible();
    // Finished tasks stay out until asked for.
    await expect(card(schema)).toHaveCount(0);
    await page.getByRole("switch", { name: "Show finished" }).click();
    await expect(card(schema)).toHaveAttribute("data-state", "done");

    // Blockers sit above what they hold up.
    expect(await top(schema)).toBeLessThan(await top(service));
    expect(await top(service)).toBeLessThan(await top(screens));
    expect(await top(screens)).toBeLessThan(await top(release));
    await page.screenshot({ path: testInfo.outputPath("dependencies.png"), animations: "disabled" });
    await page.getByRole("switch", { name: "Show finished" }).click();
    await expect(card(schema)).toHaveCount(0);

    // Finishing a blocker drops it and frees the tasks behind it, without a reload.
    await api.updateIssue(service.id, { status: "done" });
    await expect(card(service)).toHaveCount(0);
    await expect(card(screens)).toHaveAttribute("data-state", "ready");
    await expect(card(mobile)).toHaveAttribute("data-state", "ready");
    await expect(card(release)).toHaveAttribute("data-state", "waiting");
    await expect.poll(async () => (await top(screens)) - (await top(provider))).toBe(0);
    await page.screenshot({ path: testInfo.outputPath("dependencies-advanced.png"), animations: "disabled" });

    await card(screens).getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/issues/${screens.identifier}$`));
  } finally {
    await api.cleanup();
  }
});
