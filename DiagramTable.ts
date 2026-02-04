#!/usr/bin/env bun
/**
 * DiagramTable.ts - Generate Mermaid ERD diagrams from ServiceNow tables
 *
 * Usage:
 *   bun run DiagramTable.ts --table incident --depth 1 --output ~/Desktop/incident-erd
 *
 * Environment:
 *   SNOW_INSTANCE_URL - ServiceNow instance URL
 *   SNOW_USERNAME - ServiceNow username
 *   SNOW_PASSWORD - ServiceNow password
 */

import { parseArgs } from "util";
import { writeFileSync, existsSync } from "fs";
import { execSync } from "child_process";
import { join, dirname } from "path";

// Load .env if exists (check current directory and script directory)
const envPaths = [
  join(process.cwd(), ".env"),
  join(dirname(import.meta.path), ".env"),
];

for (const envPath of envPaths) {
  if (existsSync(envPath)) {
    const envContent = Bun.file(envPath).text();
    for (const line of (await envContent).split("\n")) {
      const [key, ...valueParts] = line.split("=");
      if (key && valueParts.length) {
        process.env[key.trim()] = valueParts.join("=").trim();
      }
    }
    break;
  }
}

// Parse CLI arguments
const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    table: { type: "string", short: "t" },
    depth: { type: "string", short: "d", default: "1" },
    output: { type: "string", short: "o", default: "./table-diagram" },
    "include-fields": { type: "boolean", default: true },
  },
});

const INSTANCE_URL = process.env.SNOW_INSTANCE_URL;
const USERNAME = process.env.SNOW_USERNAME;
const PASSWORD = process.env.SNOW_PASSWORD;

if (!INSTANCE_URL || !USERNAME || !PASSWORD) {
  console.error("Error: Missing ServiceNow credentials");
  console.error("Set SNOW_INSTANCE_URL, SNOW_USERNAME, SNOW_PASSWORD");
  process.exit(1);
}

if (!values.table) {
  console.error("Error: --table is required");
  process.exit(1);
}

const AUTH = Buffer.from(`${USERNAME}:${PASSWORD}`).toString("base64");

interface TableField {
  name: string;
  type: string;
  reference?: string;
  maxLength?: number;
  mandatory: boolean;
}

interface TableInfo {
  name: string;
  label: string;
  superClass?: string;
  fields: TableField[];
}

interface Relationship {
  parentTable: string;
  childTable: string;
  field: string;
  type: "reference" | "glide_list" | "document_id";
}

// Fetch from ServiceNow Table API
async function snowFetch(endpoint: string, query: string): Promise<any> {
  const url = `${INSTANCE_URL}/api/now/table/${endpoint}?sysparm_query=${encodeURIComponent(query)}&sysparm_limit=500`;

  const response = await fetch(url, {
    headers: {
      Authorization: `Basic ${AUTH}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new Error(`ServiceNow API error: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  return data.result;
}

// Get table metadata
async function getTableInfo(tableName: string): Promise<TableInfo> {
  // Get table record
  const tables = await snowFetch("sys_db_object", `name=${tableName}`);
  if (!tables.length) {
    throw new Error(`Table not found: ${tableName}`);
  }
  const tableRecord = tables[0];

  // Get fields from sys_dictionary
  const fields = await snowFetch(
    "sys_dictionary",
    `name=${tableName}^internal_type!=collection`
  );

  const tableFields: TableField[] = fields
    .filter((f: any) => f.element && !f.element.startsWith("sys_"))
    .map((f: any) => {
      // ServiceNow returns some fields as objects {value, display_value, link}
      const internalType = typeof f.internal_type === 'object'
        ? (f.internal_type?.value || f.internal_type?.display_value || 'unknown')
        : (f.internal_type || 'unknown');
      const refValue = typeof f.reference === 'object'
        ? f.reference?.value
        : f.reference;
      return {
        name: f.element,
        type: mapSnowType(internalType),
        reference: refValue || undefined,
        maxLength: f.max_length ? parseInt(f.max_length) : undefined,
        mandatory: f.mandatory === "true",
      };
    });

  return {
    name: tableName,
    label: tableRecord.label || tableName,
    superClass: tableRecord.super_class?.value || undefined,
    fields: tableFields,
  };
}

// Map ServiceNow types to ERD-friendly types
function mapSnowType(snowType: string): string {
  const typeMap: Record<string, string> = {
    string: "string",
    integer: "int",
    boolean: "bool",
    reference: "reference",
    glide_date_time: "datetime",
    glide_date: "date",
    glide_list: "list",
    journal: "journal",
    journal_input: "journal",
    html: "html",
    script: "script",
    conditions: "conditions",
    document_id: "doc_id",
  };
  return typeMap[snowType] || snowType;
}

// Find relationships for a table
async function getRelationships(tableName: string): Promise<Relationship[]> {
  const fields = await snowFetch(
    "sys_dictionary",
    `name=${tableName}^internal_typeINreference,glide_list,document_id`
  );

  return fields
    .filter((f: any) => f.reference)
    .map((f: any) => ({
      parentTable: tableName,
      childTable: f.reference.value,
      field: f.element,
      type: f.internal_type as Relationship["type"],
    }));
}

// Recursively discover related tables
async function discoverTables(
  startTable: string,
  depth: number,
  discovered: Map<string, TableInfo> = new Map(),
  relationships: Relationship[] = []
): Promise<{ tables: Map<string, TableInfo>; relationships: Relationship[] }> {
  if (depth < 0 || discovered.has(startTable)) {
    return { tables: discovered, relationships };
  }

  console.log(`Fetching: ${startTable}`);

  try {
    const tableInfo = await getTableInfo(startTable);
    discovered.set(startTable, tableInfo);

    // Get relationships
    const tableRels = await getRelationships(startTable);
    relationships.push(...tableRels);

    // Recursively discover referenced tables
    if (depth > 0) {
      for (const rel of tableRels) {
        if (!discovered.has(rel.childTable)) {
          await discoverTables(rel.childTable, depth - 1, discovered, relationships);
        }
      }
    }
  } catch (error) {
    console.warn(`Warning: Could not fetch ${startTable}: ${error}`);
  }

  return { tables: discovered, relationships };
}

// Generate Mermaid ERD
function generateMermaid(
  tables: Map<string, TableInfo>,
  relationships: Relationship[],
  includeFields: boolean
): string {
  const lines: string[] = ["erDiagram"];

  // Add table definitions
  for (const [name, info] of tables) {
    if (includeFields && info.fields.length > 0) {
      lines.push(`    ${name} {`);
      for (const field of info.fields.slice(0, 15)) { // Limit fields for readability
        let marker = "";
        if (field.name === "sys_id") {
          marker = "PK";
        } else if (field.type === "reference" && field.reference) {
          marker = field.reference; // Show referenced table name
        }
        lines.push(`        ${field.type} ${field.name}${marker ? ` "${marker}"` : ""}`);
      }
      if (info.fields.length > 15) {
        lines.push(`        string _plus_${info.fields.length - 15}_more_fields`);
      }
      lines.push("    }");
    } else {
      lines.push(`    ${name}`);
    }
  }

  // Add relationships
  const seenRels = new Set<string>();
  for (const rel of relationships) {
    // Only show relationships where both tables are in our diagram
    if (tables.has(rel.parentTable) && tables.has(rel.childTable)) {
      const relKey = `${rel.parentTable}-${rel.childTable}-${rel.field}`;
      if (!seenRels.has(relKey)) {
        seenRels.add(relKey);
        const cardinality = rel.type === "glide_list" ? "}o--o{" : "||--o{";
        lines.push(`    ${rel.parentTable} ${cardinality} ${rel.childTable} : "${rel.field}"`);
      }
    }
  }

  return lines.join("\n");
}

// Main execution
async function main() {
  const tableName = values.table!;
  const depth = parseInt(values.depth || "1");
  const outputPath = values.output!;
  const includeFields = values["include-fields"] !== false;

  console.log(`\nServiceNow Table Diagram Generator`);
  console.log(`==================================`);
  console.log(`Table: ${tableName}`);
  console.log(`Depth: ${depth}`);
  console.log(`Output: ${outputPath}`);
  console.log(`Instance: ${INSTANCE_URL}\n`);

  // Discover tables and relationships
  const { tables, relationships } = await discoverTables(tableName, depth);

  console.log(`\nDiscovered ${tables.size} tables, ${relationships.length} relationships\n`);

  // Generate Mermaid
  const mermaid = generateMermaid(tables, relationships, includeFields);

  // Write Mermaid file
  const mdContent = `# ${tableName} ERD

Generated from ServiceNow instance: ${INSTANCE_URL}
Date: ${new Date().toISOString()}

\`\`\`mermaid
${mermaid}
\`\`\`

## Tables Included

${[...tables.keys()].map((t) => `- ${t}`).join("\n")}

## Relationships

${relationships.map((r) => `- ${r.parentTable}.${r.field} → ${r.childTable}`).join("\n")}
`;

  const mdPath = outputPath.endsWith(".md") ? outputPath : `${outputPath}.md`;
  writeFileSync(mdPath, mdContent);
  console.log(`Mermaid diagram: ${mdPath}`);

  // Generate PNG using mermaid-cli
  try {
    const mermaidFile = `${outputPath}.mmd`;
    writeFileSync(mermaidFile, mermaid);

    const pngPath = `${outputPath}.png`;
    execSync(`mmdc -i "${mermaidFile}" -o "${pngPath}" -s 2 -b white`, {
      stdio: "inherit",
    });
    console.log(`PNG image: ${pngPath}`);

    // Cleanup temp file
    execSync(`rm "${mermaidFile}"`);
  } catch (error) {
    console.warn("\nWarning: Could not generate PNG (is mermaid-cli installed?)");
    console.warn("Install with: bun add -g @mermaid-js/mermaid-cli");
  }

  console.log("\nDone!");
}

main().catch((error) => {
  console.error("Error:", error.message);
  process.exit(1);
});
