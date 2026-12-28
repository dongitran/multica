import "./env";

import { test, expect } from "@playwright/test";
import pg from "pg";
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

test("user can see the sub-issue an agent is working on, joined to its parent", async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const api = await createTestApi();
  const db = new pg.Client(process.env.DATABASE_URL);
  await db.connect();
  let runtimeId: string | undefined;
  let agentId: string | undefined;
  try {
    const workspace = (await api.getWorkspaces())[0]!;
    const user = await db.query<{ id: string }>(`SELECT id FROM "user" WHERE email = $1`, [api.getEmail()]);
    const runtime = await db.query<{ id: string }>(
      `INSERT INTO agent_runtime (workspace_id, name, runtime_mode, provider, status, device_info, metadata, owner_id, last_seen_at)
       VALUES ($1, 'Dependency fixture', 'cloud', 'claude', 'online', 'E2E fixture', '{}'::jsonb, $2, now()) RETURNING id`,
      [workspace.id, user.rows[0]!.id],
    );
    runtimeId = runtime.rows[0]!.id;
    const agent = await db.query<{ id: string }>(
      `INSERT INTO agent (workspace_id, name, description, instructions, runtime_mode, runtime_config, runtime_id, visibility, permission_mode, max_concurrent_tasks, owner_id)
       VALUES ($1, 'Researcher', '', '', 'cloud', '{}'::jsonb, $2, 'private', 'private', 3, $3) RETURNING id`,
      [workspace.id, runtimeId, user.rows[0]!.id],
    );
    agentId = agent.rows[0]!.id;

    const study = await api.createIssue("Study the market", { status: "in_progress" });
    const prices = await api.createIssue("Compare prices", {
      status: "in_progress",
      parent_issue_id: study.id,
      stage: 1,
    });
    const laws = await api.createIssue("Read the rules", { status: "todo", parent_issue_id: study.id, stage: 1 });
    await db.query(
      `INSERT INTO agent_task_queue (agent_id, runtime_id, issue_id, status, dispatched_at, started_at)
       VALUES ($1, $2, $3, 'running', now(), now())`,
      [agentId, runtimeId, prices.id],
    );

    await page.setViewportSize({ width: 1440, height: 900 });
    const slug = await loginAsDefault(page);
    await page.goto(`/${slug}/dependencies`);

    const card = (issue: { identifier: string }) => page.getByTestId(`dependency-task-${issue.identifier}`);
    const top = async (issue: { identifier: string }) => (await card(issue).boundingBox())?.y ?? 0;
    await expect(card(prices)).toHaveAttribute("data-state", "running");
    await expect(page.getByText("2 open · 1 working")).toBeVisible();
    // The parent is drawn below, on a link that says the sub-issue is part of it.
    await expect(card(study)).toBeVisible();
    expect(await top(prices)).toBeLessThan(await top(study));
    await expect(page.getByTestId(`dependency-edge-${prices.id}->${study.id}`)).toHaveAttribute("data-part", "true");
    // Sub-issues nobody is working on stay off the diagram.
    await expect(card(laws)).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("dependencies-working.png"), animations: "disabled" });
  } finally {
    await api.cleanup();
    if (agentId) await db.query(`DELETE FROM agent_task_queue WHERE agent_id = $1`, [agentId]);
    if (agentId) await db.query(`DELETE FROM agent WHERE id = $1`, [agentId]);
    if (runtimeId) await db.query(`DELETE FROM agent_runtime WHERE id = $1`, [runtimeId]);
    await db.end();
  }
});
