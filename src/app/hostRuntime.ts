/** Whether the running BB host supplies an optional plugin SDK member. */
export function hostProvides(name: string): boolean {
  const runtime = (
    globalThis as {
      __bbPluginRuntime?: { pluginSdkApp?: Record<string, unknown> };
    }
  ).__bbPluginRuntime;
  return runtime?.pluginSdkApp?.[name] !== undefined;
}
