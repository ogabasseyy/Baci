export function validateToolSchemaContracts(tools, contracts, requiredTools) {
  const requiredToolSet = new Set(requiredTools);
  const toolByName = new Map(tools.map((tool) => [tool.name, tool]));
  const errors = [];

  for (const [toolName, contract] of Object.entries(contracts)) {
    if (!requiredToolSet.has(toolName)) continue;

    const tool = toolByName.get(toolName);
    if (!tool) {
      errors.push(`${toolName} is missing`);
      continue;
    }

    errors.push(
      ...validateToolSchemaContract(toolName, tool.inputSchema, contract)
    );
  }

  return errors;
}

function validateToolSchemaContract(toolName, schema, contract) {
  const errors = [];

  if (!schema || typeof schema !== 'object') {
    return [`${toolName} is missing inputSchema`];
  }

  const properties =
    schema.properties && typeof schema.properties === 'object'
      ? schema.properties
      : null;

  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const requiredField of contract.required) {
    if (!required.includes(requiredField)) {
      errors.push(`${toolName} inputSchema.required missing ${requiredField}`);
    }
  }

  if (!properties || Object.keys(properties).length === 0) {
    errors.push(`${toolName} inputSchema.properties is empty`);
    return errors;
  }

  for (const propertyName of contract.properties) {
    if (!properties[propertyName]) {
      errors.push(`${toolName} inputSchema.properties missing ${propertyName}`);
    }
  }

  const itemArraySchema = properties[contract.itemArrayProperty];
  if (!itemArraySchema || itemArraySchema.type !== 'array') {
    errors.push(
      `${toolName} inputSchema.properties.${contract.itemArrayProperty} must be an array`
    );
    return errors;
  }

  const itemProperties =
    itemArraySchema.items?.properties &&
    typeof itemArraySchema.items.properties === 'object'
      ? itemArraySchema.items.properties
      : null;

  if (!itemProperties || Object.keys(itemProperties).length === 0) {
    errors.push(
      `${toolName} inputSchema.properties.${contract.itemArrayProperty}.items.properties is empty`
    );
    return errors;
  }

  for (const propertyName of contract.itemProperties) {
    if (!itemProperties[propertyName]) {
      errors.push(
        `${toolName} inputSchema.properties.${contract.itemArrayProperty}.items.properties missing ${propertyName}`
      );
    }
  }

  return errors;
}

const ALLOWED_LOOPBACK_HOSTNAMES = new Set([
  '127.0.0.1',
  'localhost',
  '[::1]',
  '::1',
]);

export function assertLoopbackUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      `Invalid MCP_LOOPBACK_SMOKE_URL: "${value}". Expected an http:// loopback URL on 127.0.0.1, localhost, or [::1].`
    );
  }

  if (
    parsed.protocol !== 'http:' ||
    parsed.username ||
    parsed.password ||
    !ALLOWED_LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase())
  ) {
    throw new Error(
      `Invalid MCP_LOOPBACK_SMOKE_URL: "${value}". Expected an http:// loopback URL on 127.0.0.1, localhost, or [::1].`
    );
  }

  return parsed.toString();
}

export function parseRequiredTools(value, fallback) {
  if (!value) return fallback;

  const parsed = value
    .split(',')
    .map((tool) => tool.trim())
    .filter(Boolean);

  return parsed.length > 0 ? parsed : fallback;
}

export function parseTimeoutMs(value, fallback) {
  if (value == null || value === '') return fallback;

  const parsed = Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(
      `Invalid MCP_SMOKE_TIMEOUT_MS: "${value}". Expected a positive integer in milliseconds.`
    );
  }

  return parsed;
}
