# ServiceNow Diagrammer

Generate Mermaid ERD diagrams and high-resolution images from ServiceNow table schemas.

Connects to your ServiceNow instance via the Table API to extract table metadata, fields, and relationships, then generates visual diagrams.

## Features

- Automatic relationship discovery (reference fields, glide_lists)
- Configurable depth for related tables
- Mermaid ERD output (renders in GitHub, Obsidian, etc.)
- High-resolution PNG export via mermaid-cli
- Field type mapping and cardinality indicators

## Requirements

- [Bun](https://bun.sh) runtime
- ServiceNow instance with Table API access
- (Optional) [mermaid-cli](https://github.com/mermaid-js/mermaid-cli) for PNG export

## Installation

```bash
# Clone the repo
git clone https://github.com/stevethebloody/servicenow-diagrammer.git
cd servicenow-diagrammer

# Optional: Install mermaid-cli for PNG generation
bun add -g @mermaid-js/mermaid-cli
```

## Configuration

Set environment variables or create a `.env` file:

```bash
export SNOW_INSTANCE_URL="https://your-instance.service-now.com"
export SNOW_USERNAME="your_username"
export SNOW_PASSWORD="your_password"
```

Or create `.env` in the project directory:

```
SNOW_INSTANCE_URL=https://your-instance.service-now.com
SNOW_USERNAME=your_username
SNOW_PASSWORD=your_password
```

## Usage

```bash
# Basic usage - diagram a single table
bun run DiagramTable.ts --table incident

# Include related tables (depth levels)
bun run DiagramTable.ts --table incident --depth 2

# Specify output location
bun run DiagramTable.ts --table cmdb_ci --output ~/Desktop/cmdb-erd

# Disable field details (cleaner diagram for many tables)
bun run DiagramTable.ts --table task --depth 3 --no-include-fields
```

### Options

| Option | Short | Default | Description |
|--------|-------|---------|-------------|
| `--table` | `-t` | (required) | ServiceNow table name |
| `--depth` | `-d` | 1 | Levels of related tables to include |
| `--output` | `-o` | ./table-diagram | Output path (without extension) |
| `--include-fields` | | true | Show field details in diagram |

### Output

The tool generates two files:

- `{output}.md` - Mermaid diagram with metadata
- `{output}.png` - High-resolution image (if mermaid-cli installed)

## Example Output

```mermaid
erDiagram
    incident {
        string sys_id "PK"
        string number
        string short_description
        reference assigned_to "sys_user"
        reference caller_id "sys_user"
    }
    sys_user {
        string sys_id "PK"
        string name
        string email
    }
    incident ||--o{ sys_user : "assigned_to"
    incident ||--o{ sys_user : "caller_id"
```

## API Endpoints Used

```
GET /api/now/table/sys_dictionary - Field definitions
GET /api/now/table/sys_db_object - Table metadata
```

Rate limiting: 60 requests/minute on PDI instances.

## License

MIT
