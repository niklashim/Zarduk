export function freeManagerModel(m: any) {
  return (
    m.providerID === "opencode" &&
    m.enabled &&
    m.status === "active" &&
    m.cost?.length > 0 &&
    m.cost.every(
      (c: any) =>
        c.input === 0 &&
        c.output === 0 &&
        (!c.cache || Object.values(c.cache).every((v) => v === 0)),
    )
  );
}
export function managerSelection(
  models: any[],
  selected: string,
  local: string,
  cooldown: { until: number },
  now = Date.now(),
  localFallback = false,
) {
  if (selected === "local") {
    const model = models.find(
      (m) => m.providerID === "ollama" && m.id === local && m.enabled,
    );
    if (!model)
      throw Object.assign(
        Error("Selected local manager is unavailable. No fallback was used."),
        { status: 409 },
      );
    return model;
  }
  const model = models.find((m) => m.id === selected && freeManagerModel(m));
  if (!model)
    throw Object.assign(
      Error(
        `Selected free Project Manager ${selected} is unavailable. Choose an available free model in Connectors. No fallback was used.`,
      ),
      { status: 409 },
    );
  if (cooldown.until > now && localFallback) {
    const fallback = models.find(
      (m) => m.providerID === "ollama" && m.id === local && m.enabled,
    );
    if (!fallback)
      throw Object.assign(
        Error(
          "Free manager is rate limited and its configured Ollama fallback is unavailable. No paid fallback was used.",
        ),
        { status: 503 },
      );
    return fallback;
  }
  if (cooldown.until > now)
    throw Object.assign(
      Error(
        `Free Project Manager is rate limited until ${new Date(cooldown.until).toISOString()}. No local or paid fallback was used.`,
      ),
      { status: 429 },
    );
  return model;
}
