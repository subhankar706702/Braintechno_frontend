import {
  Component,
  OnInit,
  OnDestroy,
  ViewChild,
  signal
} from '@angular/core';

import { FormsModule } from '@angular/forms';

import {
  ActivatedRoute,
  Router,
  RouterLink
} from '@angular/router';

import { html2canvas } from '../vendor-bridge';
import { jsPDF } from 'jspdf';

import { TemplateDraft } from '../../../core/models';
import { TemplateStorageService } from '../../../core/template-storage.service';
import { WebsiteApiService } from '../../../core/website-api.service';
import { ConfirmDialogService } from '../../../Common/components/confirm-dialog/confirm-dialog.service';

import { HtmlviewerComponent } from '../htmlviewer.component';
import { BraintechnoEditorComponent } from '../braintechno-editor/braintechno-editor.component';

type EditorToastKind = 'success' | 'error' | 'warning' | 'info';
type PendingEditorAction = 'blank' | 'gallery' | null;
type WebsiteMode = 'single' | 'multiple';

interface WebsiteEditorPage {
  id: string;
  name: string;
  slug: string;
  design: any;
  hidden: boolean;
  locked: boolean;
  html?: string;
}

interface WebsiteEditorState {
  version: 1;
  mode: WebsiteMode;
  pages: WebsiteEditorPage[];
  activePageId: string;
  globalHeader: { enabled: boolean; businessName: string; logoUrl: string; backgroundColor: string; textColor: string; logoHeight: number; titleSize: number; menuStyle: 'plain' | 'pill' | 'underline' };
  globalFooter: { enabled: boolean; text: string };
}

interface EditorToast {
  kind: EditorToastKind;
  title: string;
  message: string;
}

@Component({
  selector: 'app-template-editor',
  standalone: true,

  imports: [
    FormsModule,
    RouterLink,
    BraintechnoEditorComponent,
    HtmlviewerComponent
  ],

  templateUrl: './template-editor.component.html',
  styleUrls: ['./template-editor.component.scss']
})
export class TemplateEditorComponent implements OnInit, OnDestroy {

  @ViewChild('editor')
  editor?: BraintechnoEditorComponent;

  template: TemplateDraft = {
    id: '',
    name: 'Untitled Template',
    description: '',
    design: {},
    html: '',
    updatedAt: '',
    createdAt: '',
    status: 'draft'
  };

  readonly dirty = signal(false);
  readonly busy = signal(false);
  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly status = signal('Loading template...');

  readonly showPreview = signal(false);
  readonly previewHtml = signal('');

  readonly showMetaEditor = signal(false);
  readonly addMenuOpen = signal(false);
  readonly saveAsMenuOpen = signal(false);
  readonly pendingAction = signal<PendingEditorAction>(null);
  readonly toast = signal<EditorToast | null>(null);

  editName = '';
  editDescription = '';

  website: WebsiteEditorState = this.createWebsiteState();
  pageNameDraft = '';
  pagesPanelCollapsed = false;
  propertiesPanelCollapsed = false;
  sharedNavPreviewOpen = false;
  websitePublished = false;
  private historyPast: string[] = [];
  private historyFuture: string[] = [];
  private lastHistorySnapshot = '';
  private historyBusy = false;
  private historyCaptureTimer?: ReturnType<typeof setTimeout>;

  private toastTimer?: ReturnType<typeof setTimeout>;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private storage: TemplateStorageService,
    private websiteApi: WebsiteApiService,
    private confirmDialog: ConfirmDialogService
  ) {}

  ngOnInit(): void {
    void this.loadTemplate();
  }

  ngOnDestroy(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.historyCaptureTimer) clearTimeout(this.historyCaptureTimer);
  }

  /**
   * Load the exact template selected
   * from the Templates page.
   */
  async loadTemplate(): Promise<void> {

    this.loading.set(true);
    this.loadError.set('');
    this.status.set('Loading template...');

    try {

      const id = String(
        this.route.snapshot.paramMap.get('id') || ''
      ).trim();

      console.log(
        '[Template Editor] Route template id:',
        id
      );

      if (!id) {

        this.loadError.set(
          'Template id is missing.'
        );

        this.status.set(
          'Template unavailable'
        );

        this.notify(
          'error',
          'Template unavailable',
          'Template id is missing.'
        );

        return;
      }

      const found =
        await this.storage.get(id);

      console.log(
        '[Template Editor] API template:',
        found
      );

      if (!found) {

        this.loadError.set(
          'No data found for this template.'
        );

        this.status.set(
          'Template not found'
        );

        this.notify(
          'error',
          'Template not found',
          'No data was found for this template.'
        );

        return;
      }

      const websiteRecord = await this.websiteApi.getWebsite(found.id).catch(() => null);
      this.websitePublished = websiteRecord?.status === 'published';
      const storedDesign: any = this.isValidDesign(found.design)
        ? found.design
        : this.createEmptyDesign();
      this.website = this.readWebsiteState(storedDesign);
      this.syncNavigationMenuItemsAcrossPages();
      const activePage = this.activePage;
      this.template = {
        ...found,
        design: activePage?.design || this.stripWebsiteState(storedDesign)
      };

      this.dirty.set(false);
      this.resetWebsiteHistory();

      this.status.set(this.websitePublished ? 'Published' : 'Template loaded');

    } catch (error) {

      console.error(
        '[Template Editor] Template load failed:',
        error
      );

      this.loadError.set(
        this.message(error) ||
        'Could not load the template.'
      );

      this.status.set(
        'Failed to load'
      );

      this.notify(
        'error',
        'Template load failed',
        this.message(error) || 'Could not load the template.'
      );

    } finally {

      this.loading.set(false);

    }
  }

  /**
   * Page editor ready.
   *
   * The child loads the input design itself.
   * Do not call loadDesign() from here, otherwise
   * ready -> loadDesign -> ready creates a reload loop.
   */
  onReady(): void {

    console.log(
      '[Template Editor] Page editor ready'
    );

    this.status.set(
      this.dirty()
        ? 'Unsaved changes'
        : 'Editor ready'
    );
  }

  /**
   * Editor content changed.
   */
  onChanged(): void {
    this.dirty.set(true);
    this.status.set('Unsaved changes');
    void this.syncSharedNavigationFromEditor();
    if (this.historyCaptureTimer) clearTimeout(this.historyCaptureTimer);
    this.historyCaptureTimer = setTimeout(() => void this.captureHistoryChange(), 180);
  }

  /**
   * Name / description changed.
   */
  markDirty(): void {
    this.dirty.set(true);
    this.status.set('Unsaved changes');
    if (this.historyCaptureTimer) clearTimeout(this.historyCaptureTimer);
    this.historyCaptureTimer = setTimeout(() => void this.captureHistoryChange(), 180);
  }

  /**
   * Save template.
   */
  async save(): Promise<void> {
    if (!this.editor) {
      this.notify('error', 'Editor not ready', 'Please wait for the editor to finish loading.');
      return;
    }
    if (!this.template.id) {
      this.notify('error', 'Template unavailable', 'Template id is missing.');
      return;
    }

    try {
      this.busy.set(true);
      this.status.set('Saving website pages...');
      const activePageId = this.website.activePageId;
      const activeDesign = await this.editor.saveDesign();
      this.persistActivePage(activeDesign);
      let activeOutput: { html: string; design: any } | null = null;

      // Export every page independently while preserving its own design.
      for (const page of this.website.pages) {
        this.editor.loadDesign(page.design);
        const output = await this.editor.exportHtml();
        page.design = this.cloneValue(output.design);
        page.html = output.html;
        if (page.id === activePageId) activeOutput = output;
      }

      const current = this.activePage;
      if (current) this.editor.loadDesign(current.design);
      const output = activeOutput || await this.editor.exportHtml();
      const websiteDesign = this.withWebsiteState(activeDesign);
      this.template = {
        ...this.template,
        design: websiteDesign,
        html: output.html,
        updatedAt: new Date().toISOString()
      };

      const previewJpg = await this.generatePreviewJpg(output.html);
      const saved = await this.storage.save(this.template, previewJpg);
      if (saved) this.template = { ...saved };

      const pagesToSave = this.website.mode === 'single'
        ? [this.website.pages.find(page => page.slug === 'main') || this.activePage!]
        : this.website.pages;
      await this.websiteApi.saveWebsite({
        templateId: this.template.id,
        name: this.template.name || 'My Website',
        websiteSlug: this.slugify(this.template.name || 'my-website'),
        mode: this.website.mode,
        pages: pagesToSave.map((page, index) => ({
          id: page.id,
          name: page.name,
          slug: page.slug,
          html: page.html || '',
          design: page.design,
          hidden: page.hidden,
          locked: page.locked,
          order: index
        })),
        globalHeader: this.website.globalHeader,
        globalFooter: this.website.globalFooter
      });

      this.dirty.set(false);
      this.status.set('Saved');
      this.resetWebsiteHistory();
      this.notify('success', 'Website saved', 'All website pages and shared sections were saved successfully.');
    } catch (error) {
      console.error('[Template Editor] Website save failed:', error);
      this.status.set('Save failed');
      this.notify('error', 'Save failed', this.message(error));
    } finally {
      this.busy.set(false);
    }
  }

  async publishWebsite(): Promise<void> {
    await this.save();
    if (this.dirty() || this.status() !== 'Saved') return;
    try {
      this.busy.set(true);
      const result = await this.websiteApi.publishWebsite(this.template.id);
      const url = `${window.location.origin}/${result.websiteSlug}`;
      this.websitePublished = true;
      this.notify('success', 'Website published', `Your public website is live: ${url}`);
      this.status.set('Published');
    } catch (error) {
      this.notify('error', 'Publish failed', this.message(error));
      this.status.set('Publish failed');
    } finally {
      this.busy.set(false);
    }
  }

  async unpublishWebsite(): Promise<void> {
    try {
      this.busy.set(true);
      await this.websiteApi.unpublishWebsite(this.template.id);
      this.websitePublished = false;
      this.notify('success', 'Website unpublished', 'The public website is now private.');
      this.status.set('Unpublished');
    } catch (error) {
      this.notify('error', 'Unpublish failed', this.message(error));
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Import  JSON.
   *
   * Supports:
   *
   * {
   *   body: {...},
   *   counters: {...}
   * }
   *
   * or:
   *
   * {
   *   design: {
   *     body: {...}
   *   }
   * }
   */
 async importJson(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];

  if (!file) {
    return;
  }

  try {
    this.busy.set(true);
    this.status.set('Importing JSON...');

    const text = await file.text();
    const parsed = JSON.parse(text);

    if (
      !parsed ||
      typeof parsed !== 'object' ||
      Array.isArray(parsed)
    ) {
      throw new Error(
        'JSON root must be an object.'
      );
    }

    /*
     * If JSON contains a "design" object,
     * use that as the editor design.
     *
     * Otherwise use the complete JSON object
     * directly as the editor design.
     */
    const design =
      parsed.design &&
      typeof parsed.design === 'object' &&
      !Array.isArray(parsed.design)
        ? parsed.design
        : parsed;

    /*
     * Validate the final design object.
     */
    if (!this.isValidDesign(design)) {
      throw new Error(
        'This file is not a valid BRAIN TECHNO design JSON.'
      );
    }

    console.log(
      '[Template Editor] Imported JSON:',
      design
    );

    /*
     * Update current template.
     */
    this.template = { ...this.template, design, html: '' };
    if (this.activePage) this.activePage.design = design;
    if (this.editor) this.editor.loadDesign(design);

    this.dirty.set(true);

    this.status.set('JSON imported');

    this.notify(
      'success',
      'Design imported',
      'The JSON design was imported successfully.'
    );

  } catch (error) {

    console.error(
      '[Template Editor] JSON import failed:',
      error
    );

    this.status.set('Import failed');

    this.notify(
      'error',
      'Import failed',
      error instanceof Error
        ? error.message
        : 'Please select a valid BRAIN TECHNO design JSON file.'
    );

  } finally {

    this.busy.set(false);

    /*
     * Allows selecting the same file again.
     */
    input.value = '';
  }
}

  /**
   * Start blank design.
   */
  async newDesign(): Promise<void> {

    const design =
      this.createEmptyDesign();

    this.template = { ...this.template, design, html: '' };
    if (this.activePage) this.activePage.design = design;

    if (this.editor) {

      this.editor.loadDesign(
        design
      );

    }

    this.dirty.set(true);

    this.status.set(
      'New blank design'
    );

    this.notify(
      'success',
      'Blank design ready',
      'A new blank design is ready to edit.'
    );
  }

  /**
   * Get latest HTML.
   */
  async capture(): Promise<string> {

    if (!this.editor) {

      throw new Error(
        'Editor is not ready.'
      );

    }

    const output =
      await this.editor.exportHtml();

    this.persistActivePage(output.design);
    this.template = {
      ...this.template,
      design: this.withWebsiteState(output.design),
      html: output.html
    };

    return output.html;
  }

  /**
   * Preview.
   */
  async preview(): Promise<void> {

    try {

      this.busy.set(true);

      const html =
        await this.capture();

      this.previewHtml.set(this.wrapPreviewHtml(html));

      this.showPreview.set(
        true
      );

      this.notify(
        'success',
        'Preview ready',
        'Your current design is ready to preview.'
      );

    } catch (error) {

      console.error(
        '[Template Editor] Preview failed:',
        error
      );

      this.notify(
        'error',
        'Preview failed',
        this.message(error)
      );

    } finally {

      this.busy.set(false);

    }
  }

  closePreview(): void {

    this.showPreview.set(
      false
    );
  }

  /**
   * JSON Download.
   */
  async downloadJson(): Promise<void> {

    try {

      if (!this.editor) {

        throw new Error(
          'Editor is not ready.'
        );

      }

      this.busy.set(true);

      const design = await this.editor.saveDesign();
      const websiteDesign = this.withWebsiteState(design);

      const blob =
        new Blob(
          [
            JSON.stringify(
              websiteDesign,
              null,
              2
            )
          ],
          {
            type:
              'application/json;charset=utf-8'
          }
        );

      this.download(
        blob,
        this.safeName() +
        '.json'
      );

      this.notify(
        'success',
        'JSON downloaded',
        'The design JSON file was downloaded successfully.'
      );

    } catch (error) {

      console.error(
        '[Template Editor] JSON export failed:',
        error
      );

      this.notify(
        'error',
        'JSON export failed',
        this.message(error)
      );

    } finally {

      this.busy.set(false);

    }
  }

  /**
   * HTML Download.
   */
  async downloadHtml(): Promise<void> {

    try {

      this.busy.set(true);

      const html =
        await this.capture();

      const blob =
        new Blob(
          [html],
          {
            type:
              'text/html;charset=utf-8'
          }
        );

      this.download(
        blob,
        this.safeName() +
        '.html'
      );

      this.notify(
        'success',
        'HTML downloaded',
        'The HTML file was downloaded successfully.'
      );

    } catch (error) {

      console.error(
        '[Template Editor] HTML export failed:',
        error
      );

      this.notify(
        'error',
        'HTML export failed',
        this.message(error)
      );

    } finally {

      this.busy.set(false);

    }
  }

  /**
   * JPG.
   */
  async downloadJpg(): Promise<void> {

    this.busy.set(true);

    let capture:
      {
        target: HTMLElement;
        cleanup: () => void;
      }
      | null = null;

    try {

      const html =
        await this.capture();

      capture =
        await this.renderForCapture(
          html
        );

      const canvas =
        await html2canvas(
          capture.target,
          {
            useCORS: true,
            backgroundColor: '#ffffff',
            scale: 2,
            windowWidth: 1200
          }
        );

      const url =
        canvas.toDataURL(
          'image/jpeg',
          0.94
        );

      this.download(
        this.dataUrlToBlob(url),
        this.safeName() +
        '.jpg'
      );

      this.notify(
        'success',
        'JPG downloaded',
        'The JPG image was downloaded successfully.'
      );

    } catch (error) {

      console.error(
        '[Template Editor] JPG export failed:',
        error
      );

      this.notify(
        'error',
        'JPG export failed',
        this.message(error)
      );

    } finally {

      capture?.cleanup();

      this.busy.set(false);

    }
  }

  /**
   * PDF.
   */
  async downloadPdf(): Promise<void> {

    this.busy.set(true);

    let capture:
      {
        target: HTMLElement;
        cleanup: () => void;
      }
      | null = null;

    try {

      const html =
        await this.capture();

      capture =
        await this.renderForCapture(
          html
        );

      const canvas =
        await html2canvas(
          capture.target,
          {
            useCORS: true,
            backgroundColor: '#ffffff',
            scale: 1.7,
            windowWidth: 1200
          }
        );

      const img =
        canvas.toDataURL(
          'image/jpeg',
          0.92
        );

      const orientation =
        canvas.width >
        canvas.height
          ? 'landscape'
          : 'portrait';

      const pdf =
        new jsPDF({
          orientation,

          unit: 'px',

          format: [
            canvas.width,
            canvas.height
          ]
        });

      pdf.addImage(
        img,
        'JPEG',
        0,
        0,
        canvas.width,
        canvas.height
      );

      pdf.save(
        this.safeName() +
        '.pdf'
      );

      this.notify(
        'success',
        'PDF downloaded',
        'The PDF file was downloaded successfully.'
      );

    } catch (error) {

      console.error(
        '[Template Editor] PDF export failed:',
        error
      );

      this.notify(
        'error',
        'PDF export failed',
        this.message(error)
      );

    } finally {

      capture?.cleanup();

      this.busy.set(false);

    }
  }

  openMetaEditor(): void {
    this.editName = this.template.name || '';
    this.editDescription = this.template.description || '';
    this.showMetaEditor.set(true);
    this.closeMenus();
  }

  closeMetaEditor(): void {
    this.showMetaEditor.set(false);
  }

  applyMetaEditor(): void {
    const name = String(this.editName || '').trim();

    if (!name) {
      this.notify(
        'error',
        'Template name required',
        'Please enter a template name before saving the details.'
      );
      return;
    }

    this.template = {
      ...this.template,
      name,
      description: String(this.editDescription || '').trim()
    };

    this.markDirty();
    this.showMetaEditor.set(false);

    this.notify(
      'success',
      'Template details updated',
      'Title and description were updated.'
    );
  }

  toggleAddMenu(): void {
    this.saveAsMenuOpen.set(false);
    this.addMenuOpen.update(value => !value);
  }

  toggleSaveAsMenu(): void {
    this.addMenuOpen.set(false);
    this.saveAsMenuOpen.update(value => !value);
  }

  closeMenus(): void {
    this.addMenuOpen.set(false);
    this.saveAsMenuOpen.set(false);
  }

  requestBlankDesign(): void {
    this.closeMenus();

    if (this.dirty()) {
      this.pendingAction.set('blank');
      this.notify(
        'warning',
        'Unsaved changes',
        'Starting a blank design will discard the current unsaved changes.'
      );
      return;
    }

    void this.newDesign();
  }

  requestGallery(): void {
    this.closeMenus();

    if (this.dirty()) {
      this.pendingAction.set('gallery');
      this.notify(
        'warning',
        'Unsaved changes',
        'Open the gallery only after saving if you want to keep these changes.'
      );
      return;
    }

    void this.router.navigateByUrl('/app/templates');
  }

  cancelPendingAction(): void {
    this.pendingAction.set(null);
  }

  confirmPendingAction(): void {
    const action = this.pendingAction();
    this.pendingAction.set(null);

    if (action === 'blank') {
      void this.newDesign();
      return;
    }

    if (action === 'gallery') {
      void this.router.navigateByUrl('/app/templates');
    }
  }

  triggerImport(input: HTMLInputElement): void {
    this.closeMenus();
    input.click();
  }

  get activePage(): WebsiteEditorPage | undefined {
    return this.website.pages.find(page => page.id === this.website.activePageId) || this.website.pages[0];
  }

  get isMultiplePage(): boolean {
    return this.website.mode === 'multiple';
  }

  /** Pages are available only after a Navigation Menu element exists in the design. */
  get hasNavigationMenu(): boolean {
    if (!this.isMultiplePage) return false;
    return this.website.pages.some(page => this.findNavbarBlock(page.design) !== null);
  }

  /**
   * The shared navigation is derived directly from the Pages list.
   * Adding, renaming, reordering, or hiding a page therefore updates
   * the header menu without maintaining a second menu configuration.
   */
  get navigationPages(): WebsiteEditorPage[] {
    return this.isMultiplePage
      ? this.website.pages.filter(page => !page.hidden)
      : [];
  }

  async setWebsiteMode(mode: WebsiteMode): Promise<void> {
    if (this.website.mode === mode) return;
    await this.checkpointHistory();
    if (mode === 'single') {
      const main = this.website.pages.find(page => page.slug === 'main') || this.website.pages[0];
      this.website.activePageId = main.id;
      // A single/offer page must never contain a website navigation menu.
      this.website.pages = this.website.pages.map(page => ({
        ...page,
        design: this.removeNavbarFromDesign(page.design)
      }));
    } else if (this.website.pages.length < 4) {
      const names = ['Main Page', 'Services', 'About', 'Contact'];
      const existing = new Set(this.website.pages.map(page => page.slug));
      for (const name of names) {
        const slug = this.slugify(name);
        if (!existing.has(slug)) this.website.pages.push(this.createWebsitePage(name, this.createEmptyDesign()));
      }
    }
    this.website.mode = mode;
    this.loadActivePage();
    if (mode === 'multiple') this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  async selectPage(page: WebsiteEditorPage): Promise<void> {
    if (page.id === this.website.activePageId) return;
    if (page.locked) { this.notify('info', 'Page locked', 'Unlock this page before selecting it for editing.'); return; }
    await this.captureActivePage();
    this.website.activePageId = page.id;
    this.template = { ...this.template, design: page.design, html: '' };
    this.editor?.loadDesign(page.design);
    this.markDirty();
  }

  async addPage(): Promise<void> {
    if (!this.isMultiplePage) return;
    await this.checkpointHistory();
    const raw = typeof window !== 'undefined' ? window.prompt('Enter page name') : null;
    const name = String(raw || '').trim();
    if (!name) return;
    const slugBase = this.slugify(name);
    let slug = slugBase;
    let suffix = 2;
    while (this.website.pages.some(page => page.slug === slug)) slug = `${slugBase}-${suffix++}`;
    await this.captureActivePage();
    const page = this.createWebsitePage(name, this.createEmptyDesign(), slug);
    this.website.pages.push(page);
    this.website.activePageId = page.id;
    this.editor?.loadDesign(page.design);
    this.template = { ...this.template, design: page.design, html: '' };
    this.syncNavigationMenuItemsAcrossPages();
    if (this.activePage) {
      this.template = { ...this.template, design: this.activePage.design, html: '' };
      this.editor?.loadDesign(this.activePage.design);
    }
    this.markDirty();
  }

  async renamePage(page: WebsiteEditorPage): Promise<void> {
    await this.checkpointHistory();
    const raw = typeof window !== 'undefined' ? window.prompt('Rename page', page.name) : null;
    const name = String(raw || '').trim();
    if (!name) return;
    page.name = name;
    page.slug = this.uniqueSlug(this.slugify(name), page.id);
    this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  async duplicatePage(page: WebsiteEditorPage): Promise<void> {
    await this.checkpointHistory();
    await this.captureActivePage();
    const copy = this.createWebsitePage(`${page.name} Copy`, this.cloneValue(page.design));
    copy.slug = this.uniqueSlug(this.slugify(copy.name), copy.id);
    this.website.pages.splice(this.website.pages.indexOf(page) + 1, 0, copy);
    this.website.activePageId = copy.id;
    this.editor?.loadDesign(copy.design);
    this.template = { ...this.template, design: copy.design, html: '' };
    this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  deletePage(page: WebsiteEditorPage): void {
    if (this.website.pages.length <= 1) {
      this.notify('warning', 'Cannot delete page', 'A website must keep at least one page.');
      return;
    }
    this.confirmDialog.confirm({
      title: 'Delete website page?',
      subtitle: `Delete "${page.name}"? You can restore this page using Undo.`,
      type: 'danger',
      icon: 'delete',
      showCancel: true,
      successButtonName: 'Delete page',
      cancelButtonName: 'Keep page',
      success: () => { void this.deletePageConfirmed(page); }
    });
  }

  private async deletePageConfirmed(page: WebsiteEditorPage): Promise<void> {
    await this.checkpointHistory();
    const index = this.website.pages.indexOf(page);
    if (index < 0) return;
    this.website.pages = this.website.pages.filter(item => item.id !== page.id);
    if (this.website.activePageId === page.id) {
      const next = this.website.pages[Math.max(0, index - 1)];
      this.website.activePageId = next.id;
      this.editor?.loadDesign(next.design);
      this.template = { ...this.template, design: next.design, html: '' };
    }
    this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  async movePage(page: WebsiteEditorPage, direction: -1 | 1): Promise<void> {
    await this.checkpointHistory();
    const index = this.website.pages.indexOf(page);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= this.website.pages.length) return;
    [this.website.pages[index], this.website.pages[target]] = [this.website.pages[target], this.website.pages[index]];
    this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  async togglePageHidden(page: WebsiteEditorPage): Promise<void> {
    await this.checkpointHistory();
    page.hidden = !page.hidden;
    this.syncNavigationMenuItemsAcrossPages();
    this.markDirty();
  }

  async togglePageLocked(page: WebsiteEditorPage): Promise<void> {
    await this.checkpointHistory();
    page.locked = !page.locked;
    if (page.id === this.website.activePageId && page.locked) this.notify('info', 'Page locked', 'Unlock this page to continue editing it.');
    this.markDirty();
  }

  togglePagesPanel(): void { this.pagesPanelCollapsed = !this.pagesPanelCollapsed; }

  toggleSharedNavPreview(): void { this.sharedNavPreviewOpen = !this.sharedNavPreviewOpen; }

  togglePropertiesPanel(): void { this.propertiesPanelCollapsed = !this.propertiesPanelCollapsed; }

  updateSharedHeader(): void {
    const header = this.website.globalHeader;
    header.businessName = String(header.businessName || '').slice(0, 100);
    header.logoHeight = Math.max(24, Math.min(100, Number(header.logoHeight) || 42));
    header.titleSize = Math.max(12, Math.min(40, Number(header.titleSize) || 20));
    this.markDirty();
  }

  onSharedLogoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      this.notify('warning', 'Invalid logo', 'Please select an image file.');
      input.value = '';
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      this.notify('warning', 'Logo is too large', 'Please select an image smaller than 2 MB.');
      input.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      this.website.globalHeader.logoUrl = String(reader.result || '');
      this.updateSharedHeader();
      input.value = '';
    };
    reader.onerror = () => this.notify('error', 'Logo upload failed', 'Could not read the selected image.');
    reader.readAsDataURL(file);
  }

  removeSharedLogo(): void {
    this.website.globalHeader.logoUrl = '';
    this.updateSharedHeader();
  }

  get canUndoWebsite(): boolean { return this.historyPast.length > 0; }
  get canRedoWebsite(): boolean { return this.historyFuture.length > 0; }

  private websiteSnapshot(): string {
    return JSON.stringify({ website: this.website, templateName: this.template.name, templateDescription: this.template.description });
  }

  private resetWebsiteHistory(): void {
    this.historyPast = [];
    this.historyFuture = [];
    this.lastHistorySnapshot = this.websiteSnapshot();
  }

  private async checkpointHistory(): Promise<void> {
    await this.captureActivePage();
    const current = this.websiteSnapshot();
    if (current !== this.lastHistorySnapshot) this.lastHistorySnapshot = current;
    this.historyPast.push(current);
    if (this.historyPast.length > 80) this.historyPast.shift();
    this.historyFuture = [];
  }

  private async captureHistoryChange(): Promise<void> {
    if (this.historyBusy || !this.editor || this.loading()) return;
    try {
      const design = await this.editor.saveDesign();
      this.persistActivePage(design);
      const current = this.websiteSnapshot();
      if (this.lastHistorySnapshot && current !== this.lastHistorySnapshot) {
        this.historyPast.push(this.lastHistorySnapshot);
        if (this.historyPast.length > 80) this.historyPast.shift();
        this.historyFuture = [];
      }
      this.lastHistorySnapshot = current;
    } catch (error) {
      console.warn('[Template Editor] History snapshot skipped:', error);
    }
  }

  async undoWebsite(): Promise<void> {
    if (!this.historyPast.length || this.historyBusy) return;
    this.historyBusy = true;
    try {
      await this.captureActivePage();
      this.historyFuture.push(this.websiteSnapshot());
      const previous = this.historyPast.pop();
      if (previous) this.restoreWebsiteSnapshot(previous);
    } finally { this.historyBusy = false; }
  }

  async redoWebsite(): Promise<void> {
    if (!this.historyFuture.length || this.historyBusy) return;
    this.historyBusy = true;
    try {
      await this.captureActivePage();
      this.historyPast.push(this.websiteSnapshot());
      const next = this.historyFuture.pop();
      if (next) this.restoreWebsiteSnapshot(next);
    } finally { this.historyBusy = false; }
  }

  private restoreWebsiteSnapshot(snapshot: string): void {
    const value = JSON.parse(snapshot);
    this.website = this.cloneValue(value.website);
    this.template = { ...this.template, name: value.templateName, description: value.templateDescription };
    this.loadActivePage();
    this.lastHistorySnapshot = this.websiteSnapshot();
    this.markDirty();
  }

  /** Read the first top-level navbar from a page design. */
  private findNavbarBlock(design: any): any | null {
    const rows = Array.isArray(design?.body?.rows) ? design.body.rows : [];
    return rows.find((row: any) => row?.type === 'navbar') || null;
  }

  private removeNavbarFromDesign(design: any): any {
    const next = this.cloneValue(design || this.createEmptyDesign());
    if (Array.isArray(next?.body?.rows)) {
      next.body.rows = next.body.rows.filter((row: any) => row?.type !== 'navbar');
    }
    return next;
  }

  private buildPageNavigationItems(): Array<Record<string, any>> {
    return this.website.pages
      .filter(page => !page.hidden)
      .map(page => ({
        label: page.name,
        url: `/${page.slug}`,
        icon: page.slug === 'main' ? 'home' : '',
        target: '_self',
        children: []
      }));
  }

  /**
   * Keep one shared navbar block in every page design. Page labels and links
   * are always derived from the Pages manager, so they cannot drift apart.
   */
  private syncNavigationMenuItemsAcrossPages(): void {
    if (!this.isMultiplePage) return;
    const source = this.website.pages
      .map(page => this.findNavbarBlock(page.design))
      .find((block: any) => !!block);
    if (!source) return;

    const sharedNavbar = this.cloneValue(source);
    sharedNavbar.content = sharedNavbar.content || {};
    sharedNavbar.content.menuItems = this.buildPageNavigationItems();

    this.website.pages = this.website.pages.map(page => {
      const design = this.cloneValue(page.design || this.createEmptyDesign());
      const rows = Array.isArray(design?.body?.rows) ? design.body.rows : [];
      design.body = design.body || { rows: [], values: {} };
      design.body.rows = [this.cloneValue(sharedNavbar), ...rows.filter((row: any) => row?.type !== 'navbar')];
      return { ...page, design };
    });

    if (this.activePage) {
      const activeDesign = this.cloneValue(this.activePage.design);
      const activeNavbar = this.findNavbarBlock(activeDesign);
      if (activeNavbar) activeNavbar.content.menuItems = this.buildPageNavigationItems();
      this.activePage.design = activeDesign;
      this.editor?.syncManagedNavigationItems(this.buildPageNavigationItems());
    }
  }

  /** Capture the just-edited navbar and propagate it to every page. */
  private async syncSharedNavigationFromEditor(): Promise<void> {
    if (!this.editor || !this.activePage || !this.isMultiplePage) return;
    try {
      const design = await this.editor.saveDesign();
      const navbar = this.findNavbarBlock(design);
      if (!navbar) {
        this.website.pages = this.website.pages.map(page => ({
          ...page,
          design: this.removeNavbarFromDesign(page.design)
        }));
        this.persistActivePage(design);
        return;
      }

      const sharedNavbar = this.cloneValue(navbar);
      sharedNavbar.content = sharedNavbar.content || {};
      sharedNavbar.content.menuItems = this.buildPageNavigationItems();
      this.editor.syncManagedNavigationItems(sharedNavbar.content.menuItems);

      this.website.pages = this.website.pages.map(page => {
        const pageDesign = this.cloneValue(page.design || this.createEmptyDesign());
        pageDesign.body = pageDesign.body || { rows: [], values: {} };
        const rows = Array.isArray(pageDesign.body.rows) ? pageDesign.body.rows : [];
        pageDesign.body.rows = [this.cloneValue(sharedNavbar), ...rows.filter((row: any) => row?.type !== 'navbar')];
        return { ...page, design: pageDesign };
      });
      const activeDesign = this.cloneValue(design);
      activeDesign.body = activeDesign.body || { rows: [], values: {} };
      const activeRows = Array.isArray(activeDesign.body.rows) ? activeDesign.body.rows : [];
      activeDesign.body.rows = [this.cloneValue(sharedNavbar), ...activeRows.filter((row: any) => row?.type !== 'navbar')];
      this.persistActivePage(activeDesign);
    } catch (error) {
      console.warn('[Template Editor] Shared navigation sync skipped:', error);
    }
  }

  private composeSharedHeaderHtml(): string {
    if (!this.isMultiplePage || !this.website.globalHeader.enabled) return '';
    const header = this.website.globalHeader;
    const links = this.website.pages.filter(page => !page.hidden).map(page =>
      `<a href="#${this.escapeAttribute(page.slug)}" style="display:inline-block;padding:9px 12px;color:${this.escapeAttribute(header.textColor)};text-decoration:none;border-radius:8px">${this.escapeHtml(page.name)}</a>`
    ).join('');
    const logo = header.logoUrl ? `<img src="${this.escapeAttribute(header.logoUrl)}" alt="${this.escapeAttribute(header.businessName)}" style="height:${header.logoHeight}px;max-width:150px;object-fit:contain">` : '';
    return `<header style="display:flex;align-items:center;gap:18px;flex-wrap:wrap;padding:12px 4vw;background:${this.escapeAttribute(header.backgroundColor)};color:${this.escapeAttribute(header.textColor)};border-bottom:1px solid #e5e7eb">${logo}<strong style="font-size:${header.titleSize}px;margin-right:auto">${this.escapeHtml(header.businessName || this.template.name || '')}</strong><nav style="display:flex;gap:6px;flex-wrap:wrap">${links}</nav></header>`;
  }

  private wrapPreviewHtml(html: string): string {
    return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0">${html}</body></html>`;
  }

  private escapeHtml(value: string): string { return String(value || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] || char)); }
  private escapeAttribute(value: string): string { return this.escapeHtml(value); }

  private async captureActivePage(): Promise<void> {
    if (!this.editor || !this.activePage) return;
    const design = await this.editor.saveDesign();
    this.persistActivePage(design);
  }

  private persistActivePage(design: any): void {
    if (this.activePage) this.activePage.design = this.cloneValue(design);
  }

  private loadActivePage(): void {
    const page = this.activePage;
    if (!page) return;
    this.template = { ...this.template, design: page.design, html: '' };
    this.editor?.loadDesign(page.design);
  }

  private createWebsiteState(): WebsiteEditorState {
    const main = this.createWebsitePage('Main Page', this.createEmptyDesign(), 'main');
    return {
      version: 1,
      mode: 'multiple',
      pages: [main],
      activePageId: main.id,
      globalHeader: { enabled: true, businessName: this.template?.name || '', logoUrl: '', backgroundColor: '#ffffff', textColor: '#20232b', logoHeight: 42, titleSize: 20, menuStyle: 'plain' },
      globalFooter: { enabled: false, text: '' }
    };
  }

  private createWebsitePage(name: string, design: any, slug?: string): WebsiteEditorPage {
    const id = `page-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    return { id, name, slug: slug || this.slugify(name), design: this.cloneValue(design), hidden: false, locked: false, html: '' };
  }

  private readWebsiteState(design: any): WebsiteEditorState {
    const saved = design?._btWebsite;
    if (saved && saved.version === 1 && Array.isArray(saved.pages) && saved.pages.length) {
      const mode: WebsiteMode = saved.mode === 'single' ? 'single' : 'multiple';
      const pages = saved.pages.map((page: any) => {
        const pageDesign = this.isValidDesign(page.design) ? page.design : this.createEmptyDesign();
        return {
          id: String(page.id || `page-${Math.random().toString(36).slice(2)}`),
          name: String(page.name || 'Untitled Page'),
          slug: String(page.slug || this.slugify(page.name || 'page')),
          design: mode === 'single' ? this.removeNavbarFromDesign(pageDesign) : pageDesign,
          hidden: !!page.hidden,
          locked: !!page.locked,
          html: String(page.html || '')
        };
      });
      return {
        version: 1,
        mode,
        pages,
        activePageId: pages.some((page: WebsiteEditorPage) => page.id === saved.activePageId) ? saved.activePageId : pages[0].id,
        globalHeader: { enabled: saved.globalHeader?.enabled !== false, businessName: String(saved.globalHeader?.businessName || ''), logoUrl: String(saved.globalHeader?.logoUrl || ''), backgroundColor: String(saved.globalHeader?.backgroundColor || '#ffffff'), textColor: String(saved.globalHeader?.textColor || '#20232b'), logoHeight: Math.max(24, Math.min(100, Number(saved.globalHeader?.logoHeight) || 42)), titleSize: Math.max(12, Math.min(40, Number(saved.globalHeader?.titleSize) || 20)), menuStyle: ['plain', 'pill', 'underline'].includes(saved.globalHeader?.menuStyle) ? saved.globalHeader.menuStyle : 'plain' },
        globalFooter: { enabled: false, text: '' }
      };
    }
    const legacy = this.stripWebsiteState(design);
    const main = this.createWebsitePage('Main Page', legacy, 'main');
    const pages = [main];
    for (const name of ['Services', 'About', 'Contact']) pages.push(this.createWebsitePage(name, this.createEmptyDesign()));
    return { version: 1, mode: 'multiple', pages, activePageId: main.id, globalHeader: { enabled: true, businessName: '', logoUrl: '', backgroundColor: '#ffffff', textColor: '#20232b', logoHeight: 42, titleSize: 20, menuStyle: 'plain' }, globalFooter: { enabled: false, text: '' } };
  }

  private withWebsiteState(activeDesign: any): any {
    this.persistActivePage(activeDesign);
    return { ...this.cloneValue(activeDesign), _btWebsite: this.cloneValue(this.website) };
  }

  private stripWebsiteState(design: any): any {
    if (!design || typeof design !== 'object') return this.createEmptyDesign();
    const { _btWebsite, ...legacy } = design;
    return this.isValidDesign(legacy) ? legacy : this.createEmptyDesign();
  }

  private slugify(value: string): string {
    return String(value || 'page').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'page';
  }

  private uniqueSlug(base: string, exceptId: string): string {
    let slug = base || 'page';
    let suffix = 2;
    while (this.website.pages.some(page => page.id !== exceptId && page.slug === slug)) slug = `${base}-${suffix++}`;
    return slug;
  }

  private cloneValue<T>(value: T): T {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  private notify(
    kind: EditorToastKind,
    title: string,
    message: string
  ): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
    }

    this.toast.set({ kind, title, message });

    this.toastTimer = setTimeout(() => {
      this.toast.set(null);
      this.toastTimer = undefined;
    }, 4200);
  }

  dismissToast(): void {
    if (this.toastTimer) {
      clearTimeout(this.toastTimer);
      this.toastTimer = undefined;
    }

    this.toast.set(null);
  }

  /**
   * Preview image used while saving.
   */
  private async generatePreviewJpg(
    html: string
  ): Promise<string> {

    let capture:
      {
        target: HTMLElement;
        cleanup: () => void;
      }
      | null = null;

    try {

      capture =
        await this.renderForCapture(
          html
        );

      const canvas =
        await html2canvas(
          capture.target,
          {
            useCORS: true,
            backgroundColor:
              '#ffffff',
            scale: 1.35,
            windowWidth: 1200
          }
        );

      return canvas.toDataURL(
        'image/jpeg',
        0.9
      );

    } finally {

      capture?.cleanup();

    }
  }

  /**
   * Isolated render.
   */
  private async renderForCapture(
    html: string
  ): Promise<{
    target: HTMLElement;
    cleanup: () => void;
  }> {

    const box =
      document.createElement(
        'div'
      );

    box.style.cssText = `
      position: fixed;
      left: -12000px;
      top: 0;
      width: 1200px;
      background: #fff;
      z-index: -1;
      overflow: hidden;
    `;

    const iframe =
      document.createElement(
        'iframe'
      );

    iframe.style.cssText = `
      width: 1200px;
      height: 1600px;
      border: 0;
      background: #fff;
      display: block;
    `;

    box.appendChild(
      iframe
    );

    document.body.appendChild(
      box
    );

    const doc =
      iframe.contentDocument;

    if (!doc) {

      box.remove();

      throw new Error(
        'Could not create preview document.'
      );

    }

    doc.open();

    doc.write(
      html
    );

    doc.close();

    await new Promise<void>(
      resolve => {
        setTimeout(
          resolve,
          900
        );
      }
    );

    const height =
      Math.max(
        doc.body?.scrollHeight || 0,

        doc.documentElement
          ?.scrollHeight || 0,

        800
      );

    iframe.style.height =
      `${height}px`;

    return {

      target:
        doc.documentElement,

      cleanup: () => {
        box.remove();
      }

    };
  }

  private dataUrlToBlob(
    dataUrl: string
  ): Blob {

    const parts =
      dataUrl.split(',');

    const header =
      parts[0];

    const data =
      parts[1];

    const mime =
      /data:(.*?);/
        .exec(header)?.[1]
        ||
      'application/octet-stream';

    const bytes =
      atob(data);

    const array =
      new Uint8Array(
        bytes.length
      );

    for (
      let i = 0;
      i < bytes.length;
      i++
    ) {

      array[i] =
        bytes.charCodeAt(i);

    }

    return new Blob(
      [array],
      {
        type: mime
      }
    );
  }

  private download(
    blob: Blob,
    name: string
  ): void {

    const url =
      URL.createObjectURL(
        blob
      );

    const anchor =
      document.createElement(
        'a'
      );

    anchor.href =
      url;

    anchor.download =
      name;

    document.body.appendChild(
      anchor
    );

    anchor.click();

    anchor.remove();

    setTimeout(
      () => {
        URL.revokeObjectURL(
          url
        );
      },
      1000
    );
  }

  private safeName(): string {

    return (
      this.template.name ||
      'brain-techno-template'
    )
      .toLowerCase()
      .replace(
        /[^a-z0-9]+/g,
        '-'
      )
      .replace(
        /^-+|-+$/g,
        ''
      )
      ||
      'brain-techno-template';
  }

  private isValidDesign(
    design: unknown
  ): boolean {

    if (
      !design ||
      typeof design !== 'object'
    ) {
      return false;
    }

    const value =
      design as Record<
        string,
        unknown
      >;

    return !!value['body'] && typeof value['body'] === 'object';
  }

  private createEmptyDesign(): any {

    return {

      counters: {},

      body: {

        rows: [],

        values: {

          backgroundColor:
            '#ffffff',

          contentWidth:
            '600px',

          fontFamily: {

            label:
              'Arial',

            value:
              'arial,helvetica,sans-serif'

          }

        }

      },

      schemaVersion: 21
    };
  }

  private message(
    error: unknown
  ): string {

    if (
      error instanceof Error
    ) {

      return error.message;

    }

    return 'Unknown error';
  }
}