// @ts-check

export class OfflineService {
    /** @param {string} integrationId @param {Record<string, any>} [context] */
    listTasks(integrationId, context = {}) { return this.integrations.getAdapter(integrationId).listTasks(context); }
    /** @param {import("../app/integration-registry.js").IntegrationRegistry} integrations */
    constructor(integrations) { this.integrations = integrations; }
    /** @param {string} integrationId @param {string} resource @param {Record<string, any>} [context] */
    resolveWithIntegration(integrationId, resource, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.resolve !== "function") throw new TypeError(`Integration ${integrationId} does not support offline resolution`);
        return adapter.resolve(resource, context);
    }
    /** @param {string} integrationId @param {unknown} resource @param {Record<string, any>} [context] */
    submitWithIntegration(integrationId, resource, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.submit !== "function") throw new TypeError(`Integration ${integrationId} does not support offline submission`);
        return adapter.submit(resource, context);
    }
    /** @param {string} integrationId @param {Record<string, any>} [context] */
    checkAccount(integrationId, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.checkAccount !== "function") throw new TypeError(`Integration ${integrationId} does not support account checks`);
        return adapter.checkAccount(context);
    }
    /** @param {string} integrationId @param {string} keyword @param {Record<string, any>} [context] */
    searchFiles(integrationId, keyword, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.searchFiles !== "function") throw new TypeError(`Integration ${integrationId} does not support file search`);
        return adapter.searchFiles(keyword, context);
    }
    /** @param {string} integrationId @param {Record<string, any>} [context] */
    getAccountIdentity(integrationId, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.getAccountIdentity !== "function") throw new TypeError(`Integration ${integrationId} does not support account identity`);
        return adapter.getAccountIdentity(context);
    }
    /** @param {string} integrationId @param {string} keyword @param {Record<string, any>} [context] */
    searchFilePage(integrationId, keyword, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.searchFilePage !== "function") throw new TypeError(`Integration ${integrationId} does not support paged file search`);
        return adapter.searchFilePage(keyword, context);
    }
    /** @param {string} integrationId @param {string} keyword @param {Record<string, any>} [context] */
    searchFolders(integrationId, keyword, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.searchFolders !== "function") throw new TypeError(`Integration ${integrationId} does not support folder search`);
        return adapter.searchFolders(keyword, context);
    }
    /** @param {string} integrationId @param {string} folderId @param {Record<string, any>} [context] */
    listDirectory(integrationId, folderId, context = {}) { return this.integrations.getAdapter(integrationId).listDirectory(folderId, context); }
    /** @param {string} integrationId @param {any} file @param {Record<string, any>} [context] */
    uploadSubtitle(integrationId, file, context = {}) { return this.integrations.getAdapter(integrationId).uploadSubtitle(file, context); }
    /** @param {string} integrationId @param {any} file @param {Record<string, any>} [context] */
    uploadAsset(integrationId, file, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.uploadAsset !== "function") throw new TypeError(`Integration ${integrationId} does not support asset upload`);
        return adapter.uploadAsset(file, context);
    }
    /** @param {string} integrationId @param {string} fileId @param {string} newName @param {Record<string, any>} [context] */
    renameFile(integrationId, fileId, newName, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.renameFile !== "function") throw new TypeError(`Integration ${integrationId} does not support file rename`);
        return adapter.renameFile(fileId, newName, context);
    }
    /** @param {string} integrationId @param {string[]} fileIds @param {Record<string, any>} [context] */
    deleteFiles(integrationId, fileIds, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.deleteFiles !== "function") throw new TypeError(`Integration ${integrationId} does not support file deletion`);
        return adapter.deleteFiles(fileIds, context);
    }
    /** @param {string} integrationId @param {string[]} fileIds @param {string} targetFolderId @param {Record<string, any>} [context] */
    moveItems(integrationId, fileIds, targetFolderId, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.moveItems !== "function") throw new TypeError(`Integration ${integrationId} does not support moving items`);
        return adapter.moveItems(fileIds, targetFolderId, context);
    }
    /** @param {string} integrationId @param {string} path @param {Record<string, any>} [context] */
    ensureFolderPath(integrationId, path, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.ensureFolderPath !== "function") throw new TypeError(`Integration ${integrationId} does not support folder resolution`);
        return adapter.ensureFolderPath(path, context);
    }
    /** @param {string} integrationId @param {string} name @param {string} [parentFolderId] @param {Record<string, any>} [context] */
    createFolder(integrationId, name, parentFolderId = "0", context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.createFolder !== "function") throw new TypeError(`Integration ${integrationId} does not support folder creation`);
        return adapter.createFolder(name, parentFolderId, context);
    }
    /** @param {string} integrationId @param {Record<string, any> | string} match @param {Record<string, any>} [context] */
    getDirectUrl(integrationId, match, context = {}) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.getDirectUrl !== "function") throw new TypeError(`Integration ${integrationId} does not support direct URL resolution`);
        return adapter.getDirectUrl(match, context);
    }
    /** @param {string} integrationId @param {Record<string, any>} match @param {string} [mode] */
    getPlayUrl(integrationId, match, mode) {
        const adapter = this.integrations.getAdapter(integrationId);
        return typeof adapter.getPlayUrl === "function" ? adapter.getPlayUrl(match, mode) : null;
    }
    /** @param {string} integrationId @param {string} folderId */
    getFolderUrl(integrationId, folderId) {
        const adapter = this.integrations.getAdapter(integrationId);
        return typeof adapter.getFolderUrl === "function" ? adapter.getFolderUrl(folderId) : null;
    }
    /** @param {string} integrationId */
    getIntegrationHomeUrl(integrationId) {
        const adapter = this.integrations.getAdapter(integrationId);
        if (typeof adapter.homeUrl !== "string") throw new TypeError(`Integration ${integrationId} does not declare a home URL`);
        return adapter.homeUrl;
    }
}
