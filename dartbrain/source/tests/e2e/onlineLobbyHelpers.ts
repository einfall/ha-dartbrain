import { expect, type Page } from '@playwright/test';

/** Public lobbies remain supported by the protocol; Home now focuses on local profile play. */
export async function createOnlineLobby(page: Page): Promise<{ lobbyId: string; inviteCode: string }> {
  await page.goto('/?e2e=1');
  await expect.poll(() => page.evaluate(() => Boolean((window as unknown as {
    __ws?: { sessionId(): string | null };
  }).__ws?.sessionId()))).toBe(true);
  await page.evaluate(() => (window as unknown as { __ws: { send(message: object): void } }).__ws.send({
    type: 'create_lobby', acceptsJoins: true,
  }));
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('dartbrain_reconnect') ?? '{}').lobbyId)).toBeTruthy();
  const lobbyId = await page.evaluate(() => JSON.parse(sessionStorage.getItem('dartbrain_reconnect')!).lobbyId as string);
  await page.goto('/lobby/' + lobbyId);
  const code = page.getByText('Invite Code', { exact: true }).locator('..').locator('code');
  await expect(code).toBeVisible();
  const inviteCode = (await code.textContent())!.trim();
  expect(inviteCode).toMatch(/^[A-Z0-9]{6}$/);
  return { lobbyId, inviteCode };
}

export async function joinOnlineLobby(page: Page, inviteCode: string): Promise<void> {
  await page.goto('/lobby/join/' + encodeURIComponent(inviteCode.trim()));
  await expect(page.getByRole('textbox', { name: 'New player', exact: true })).toBeVisible();
}

export async function addOnlinePlayer(page: Page, name: string): Promise<void> {
  await page.getByRole('textbox', { name: 'New player', exact: true }).fill(name);
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
}
