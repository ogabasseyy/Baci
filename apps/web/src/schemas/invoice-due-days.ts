import {
  PROFORMA_INVOICE_DUE_DAY_OPTIONS,
  type ProformaInvoiceDueDays,
} from '@baci/shared';
import { z } from 'zod';

const [firstDay, secondDay, thirdDay, fourthDay] =
  PROFORMA_INVOICE_DUE_DAY_OPTIONS;

export const invoiceDueDaysSchema: z.ZodOptional<
  z.ZodType<ProformaInvoiceDueDays>
> = z
  .union([
    z.literal(firstDay),
    z.literal(secondDay),
    z.literal(thirdDay),
    z.literal(fourthDay),
  ])
  .optional();
