export async function until(check: () => boolean) {
  const deadline = Date.now() + 5000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for the check to pass');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
