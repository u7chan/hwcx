export function runInBackground(label: string, task: Promise<unknown>) {
  task.catch((error) => console.error(label, error))
}
