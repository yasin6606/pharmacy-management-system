import { AppDataSource } from '../../core/config/database';
import { PurchaseOrder } from './entities/PurchaseOrder';
import { Supplier } from './entities/Supplier';
import { ocrClient } from './ocr/ocrClient';
import { requireId } from '../inventory/validators';

export class PurchasingService {
  private poRepo = AppDataSource.getRepository(PurchaseOrder);
  private supplierRepo = AppDataSource.getRepository(Supplier);

  async createOrder(data: Partial<PurchaseOrder>) {
    // Copy known fields only: an `id` in the body would overwrite that order
    const order = this.poRepo.create({
      supplierId: requireId(data.supplierId, 'supplierId'),
      branchId: requireId(data.branchId, 'branchId'),
      createdById: data.createdById,
      items: data.items,
      invoiceImageUrl: data.invoiceImageUrl,
    });
    return this.poRepo.save(order);
  }

  async processInvoiceImage(imageBuffer: Buffer) {
    const ocrResult = await ocrClient.parseInvoice(imageBuffer);
    // Return structured preview
    return ocrResult;
  }
}
