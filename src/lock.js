import { AppError } from "./errors.js";

/** Runs work that reads the setup, changes it and saves it, one person at a time for each project. */
export async function whileLocked(app, project, work) {
  const token = await app.store.lock(project.id, app.now().getTime());
  if (!token) throw new AppError("BUSY", "The setup of this project is being changed right now. Nothing was changed by this step. Wait half a minute, then try again.");
  try {
    return await work();
  } finally {
    await app.store.unlock(project.id, token);
  }
}
