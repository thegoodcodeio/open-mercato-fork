import { Migration } from '@mikro-orm/migrations';

export class Migration20261210110000_product_configurator extends Migration {

  override name = 'Migration20261210110000';

  override up(): void | Promise<void> {
    this.addSql(`alter table "product_configurator_snapshots" alter column "net_price" type numeric using ("net_price"::numeric);`);
  }

  override down(): void | Promise<void> {
    this.addSql(`alter table "product_configurator_snapshots" alter column "net_price" type numeric(18,4) using ("net_price"::numeric(18,4));`);
  }

}
