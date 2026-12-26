import {SettingsService} from '../src/modules/settings/settings.service';
import {AppDataSource} from '../src/core/config/database';

jest.mock('../src/core/config/database', () => ({
    AppDataSource: {getRepository: jest.fn()},
}));

describe('SettingsService', () => {
    let service: SettingsService;
    let repo: any;

    beforeEach(() => {
        repo = {
            findOneBy: jest.fn(),
            create: jest.fn((d) => d),
            save: jest.fn(async (d) => d),
            find: jest.fn(async () => []),
        };
        (AppDataSource.getRepository as jest.Mock).mockReturnValue(repo);
        service = new SettingsService();
    });

    it('getFranchiseAmount returns 0 when unset', async () => {
        repo.findOneBy.mockResolvedValue(null);
        expect(await service.getFranchiseAmount()).toBe(0);
    });

    it('getFranchiseAmount parses stored value', async () => {
        repo.findOneBy.mockResolvedValue({key: 'franchise_amount', value: '1500'});
        expect(await service.getFranchiseAmount()).toBe(1500);
    });

    it('setFranchiseAmount creates when missing', async () => {
        repo.findOneBy.mockResolvedValue(null);
        await service.setFranchiseAmount(2000);
        expect(repo.create).toHaveBeenCalledWith({key: 'franchise_amount', value: 2000});
        expect(repo.save).toHaveBeenCalled();
    });

    it('setFranchiseAmount updates existing', async () => {
        const existing = {key: 'franchise_amount', value: 100};
        repo.findOneBy.mockResolvedValue(existing);
        await service.setFranchiseAmount(300);
        expect(existing.value).toBe(300);
        expect(repo.save).toHaveBeenCalledWith(existing);
    });

    it.each([
        [null, 70],
        ['', 70],
        ['0', 0],
        ['50', 50],
        ['150', 70],
    ])('coverage setting %p gives %i percent', async (value, expected) => {
        repo.findOneBy.mockResolvedValue(value === null ? null : {value});
        expect(await service.getDefaultInsuranceCoveragePercent()).toBe(expected);
    });

    it('upsertIntegrations saves nothing when any entry is invalid', async () => {
        await expect(
            service.upsertIntegrations([
                {key: 'titak_base_url', value: 'https://x'},
                {key: 'nope', value: 'y'},
            ])
        ).rejects.toMatchObject({statusCode: 400});
        expect(repo.save).not.toHaveBeenCalled();
    });

    it('upsertIntegrations leaves a secret unchanged when blank or masked', async () => {
        repo.find.mockResolvedValue([{key: 'titak_api_key', value: 'secret-1234'}]);
        await service.upsertIntegrations([{key: 'titak_api_key', value: '*******1234'}]);
        await service.upsertIntegrations([{key: 'titak_api_key', value: '   '}]);
        expect(repo.save).not.toHaveBeenCalled();
    });
});
