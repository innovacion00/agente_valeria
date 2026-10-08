import 'dotenv/config';
import { Store } from '../src/store/store';

const store = new Store(process.env.DB_PATH ?? './data/agent.db', 'dry-run');
for (const row of store.recent(30)) {
  console.log(`${row.updated_at}  ${row.status.padEnd(10)}  ${row.from_addr}  |  ${row.subject}  |  ${row.reason}`);
  for (const action of store.actionsFor(row.id)) {
    console.log(`    - ${action.tool}  args=${action.args.slice(0, 200)}  ->  ${action.result.slice(0, 200)}`);
  }
}
store.close();
