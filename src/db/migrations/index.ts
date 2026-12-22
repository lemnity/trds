import * as migration_20261025_195018_initial from './20261025_195018_initial'
import * as migration_20261027_104849_people_works_catalog from './20261027_104849_people_works_catalog'
import * as migration_20261114_200415_refund_claims from './20261114_200415_refund_claims'
import * as migration_20261119_063001_seat_pricing_templates from './20261119_063001_seat_pricing_templates'
import * as migration_20261119_064005_belinskogo_hall from './20261119_064005_belinskogo_hall'
import * as migration_20261119_085320_performance_title from './20261119_085320_performance_title'
import * as migration_20261119_184512_show_seats_per_performance from './20261119_184512_show_seats_per_performance'
import * as migration_20261124_130834_cast_split from './20261124_130834_cast_split'
import * as migration_20261124_132528_gallery_files from './20261124_132528_gallery_files'
import * as migration_20261125_143725_review_links from './20261125_143725_review_links'
import * as migration_20261125_145044_review_no_order from './20261125_145044_review_no_order'
import * as migration_20261125_145531_people_groups from './20261125_145531_people_groups'
import * as migration_20261125_152140_news_rich_body from './20261125_152140_news_rich_body'
import * as migration_20261127_085035_entry_seats_to_performance from './20261127_085035_entry_seats_to_performance'
import * as migration_20261208_214202_performance_widget_sale from './20261208_214202_performance_widget_sale'
import * as migration_20261219_102158_show_intermission from './20261219_102158_show_intermission'
import * as migration_20261219_153839_consent_evidence from './20261219_153839_consent_evidence'
import * as migration_20261219_154746_account_deletion from './20261219_154746_account_deletion'
import * as migration_20261219_180740_refund_claims_health from './20261219_180740_refund_claims_health'
import * as migration_20261219_185920_cookie_consents from './20261219_185920_cookie_consents'
import * as migration_20261219_213620_legal_block_b from './20261219_213620_legal_block_b'
import * as migration_20261219_220504_certificate_refund_extension from './20261219_220504_certificate_refund_extension'
import * as migration_20261220_070953_exchange_and_certificate_refund from './20261220_070953_exchange_and_certificate_refund'
import * as migration_20261221_184131_teaser_and_repertoire from './20261221_184131_teaser_and_repertoire'
import * as migration_20261222_093806_hero_slide from './20261222_093806_hero_slide'

export const migrations = [
  {
    up: migration_20261025_195018_initial.up,
    down: migration_20261025_195018_initial.down,
    name: '20261025_195018_initial',
  },
  {
    up: migration_20261027_104849_people_works_catalog.up,
    down: migration_20261027_104849_people_works_catalog.down,
    name: '20261027_104849_people_works_catalog',
  },
  {
    up: migration_20261114_200415_refund_claims.up,
    down: migration_20261114_200415_refund_claims.down,
    name: '20261114_200415_refund_claims',
  },
  {
    up: migration_20261119_063001_seat_pricing_templates.up,
    down: migration_20261119_063001_seat_pricing_templates.down,
    name: '20261119_063001_seat_pricing_templates',
  },
  {
    up: migration_20261119_064005_belinskogo_hall.up,
    down: migration_20261119_064005_belinskogo_hall.down,
    name: '20261119_064005_belinskogo_hall',
  },
  {
    up: migration_20261119_085320_performance_title.up,
    down: migration_20261119_085320_performance_title.down,
    name: '20261119_085320_performance_title',
  },
  {
    up: migration_20261119_184512_show_seats_per_performance.up,
    down: migration_20261119_184512_show_seats_per_performance.down,
    name: '20261119_184512_show_seats_per_performance',
  },
  {
    up: migration_20261124_130834_cast_split.up,
    down: migration_20261124_130834_cast_split.down,
    name: '20261124_130834_cast_split',
  },
  {
    up: migration_20261124_132528_gallery_files.up,
    down: migration_20261124_132528_gallery_files.down,
    name: '20261124_132528_gallery_files',
  },
  {
    up: migration_20261125_143725_review_links.up,
    down: migration_20261125_143725_review_links.down,
    name: '20261125_143725_review_links',
  },
  {
    up: migration_20261125_145044_review_no_order.up,
    down: migration_20261125_145044_review_no_order.down,
    name: '20261125_145044_review_no_order',
  },
  {
    up: migration_20261125_145531_people_groups.up,
    down: migration_20261125_145531_people_groups.down,
    name: '20261125_145531_people_groups',
  },
  {
    up: migration_20261125_152140_news_rich_body.up,
    down: migration_20261125_152140_news_rich_body.down,
    name: '20261125_152140_news_rich_body',
  },
  {
    up: migration_20261127_085035_entry_seats_to_performance.up,
    down: migration_20261127_085035_entry_seats_to_performance.down,
    name: '20261127_085035_entry_seats_to_performance',
  },
  {
    up: migration_20261208_214202_performance_widget_sale.up,
    down: migration_20261208_214202_performance_widget_sale.down,
    name: '20261208_214202_performance_widget_sale',
  },
  {
    up: migration_20261219_102158_show_intermission.up,
    down: migration_20261219_102158_show_intermission.down,
    name: '20261219_102158_show_intermission',
  },
  {
    up: migration_20261219_153839_consent_evidence.up,
    down: migration_20261219_153839_consent_evidence.down,
    name: '20261219_153839_consent_evidence',
  },
  {
    up: migration_20261219_154746_account_deletion.up,
    down: migration_20261219_154746_account_deletion.down,
    name: '20261219_154746_account_deletion',
  },
  {
    up: migration_20261219_180740_refund_claims_health.up,
    down: migration_20261219_180740_refund_claims_health.down,
    name: '20261219_180740_refund_claims_health',
  },
  {
    up: migration_20261219_185920_cookie_consents.up,
    down: migration_20261219_185920_cookie_consents.down,
    name: '20261219_185920_cookie_consents',
  },
  {
    up: migration_20261219_213620_legal_block_b.up,
    down: migration_20261219_213620_legal_block_b.down,
    name: '20261219_213620_legal_block_b',
  },
  {
    up: migration_20261219_220504_certificate_refund_extension.up,
    down: migration_20261219_220504_certificate_refund_extension.down,
    name: '20261219_220504_certificate_refund_extension',
  },
  {
    up: migration_20261220_070953_exchange_and_certificate_refund.up,
    down: migration_20261220_070953_exchange_and_certificate_refund.down,
    name: '20261220_070953_exchange_and_certificate_refund',
  },
  {
    up: migration_20261221_184131_teaser_and_repertoire.up,
    down: migration_20261221_184131_teaser_and_repertoire.down,
    name: '20261221_184131_teaser_and_repertoire',
  },
  {
    up: migration_20261222_093806_hero_slide.up,
    down: migration_20261222_093806_hero_slide.down,
    name: '20261222_093806_hero_slide',
  },
]
