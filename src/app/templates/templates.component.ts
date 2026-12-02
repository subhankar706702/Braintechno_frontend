import {
  ChangeDetectorRef,
  Component
} from '@angular/core';

import {
  Router
} from '@angular/router';

import {
  AuthService
} from '../core/auth.service';

import {
  TemplateDraft
} from '../core/models';

import {
  TemplateStorageService
} from '../core/template-storage.service';

import {
  IndiaDatePipe
} from '../shared/india-date.pipe';

import {
  ConfirmDialogComponent
} from '../Common/components/confirm-dialog/confirm-dialog.component';

import {
  ConfirmDialogService
} from '../Common/components/confirm-dialog/confirm-dialog.service';


@Component({
  selector: 'app-templates',
  standalone: true,

  imports: [
    IndiaDatePipe
  ],

  templateUrl:
    './templates.component.html',

  styleUrl:
    './templates.component.scss'
})
export class TemplatesComponent {

  items: TemplateDraft[] = [];

  loading = false;

  loadError = '';

  openMenuId = '';

  deleteTarget:
    TemplateDraft | null =
    null;

  deleting = false;

  showCreateTypeDialog = false;


  constructor(
    public auth:
      AuthService,

    private storage:
      TemplateStorageService,

    private router:
      Router,

    private cdr:
      ChangeDetectorRef,

    private confirmDialogService:
      ConfirmDialogService
  ) {}


  ngOnInit(): void {
    void this.refresh();
  }


  get accountId(): string {

    return String(
      this.auth.user()
        ?.accountId ??
      ''
    );
  }


  previewUrl(
    item: TemplateDraft
  ): string {

    return this.storage.previewUrl(
      item
    );
  }


  displayTitle(
    value:
      string |
      null |
      undefined
  ): string {

    return this.truncate(
      String(
        value ||
        'Untitled template'
      ),
      30
    );
  }


  displayDescription(
    value:
      string |
      null |
      undefined
  ): string {

    const text =
      String(
        value ||
        'No description added yet.'
      ).trim();

    return this.truncate(
      text,
      100
    );
  }


  toggleMenu(
    item: TemplateDraft,
    event?: Event
  ): void {

    event?.stopPropagation();

    this.openMenuId =
      this.openMenuId ===
      item.id
        ? ''
        : item.id;
  }


  closeMenu(): void {
    this.openMenuId = '';
  }


  isMenuOpen(
    item: TemplateDraft
  ): boolean {

    return (
      this.openMenuId ===
      item.id
    );
  }


  openTemplateGallery():
    void {

    void this.router
      .navigateByUrl(
        '/app/template-gallery'
      );
  }


  async refresh():
    Promise<void> {

    const accountId =
      this.accountId;

    if (!accountId) {

      this.items = [];
      this.loading = false;

      this.loadError =
        'Your account session is unavailable. Please sign in again.';

      this.cdr
        .detectChanges();

      return;
    }


    try {

      this.loading = true;
      this.loadError = '';

      this.closeMenu();

      this.cdr
        .detectChanges();


      const result =
        await this.storage.list(
          accountId
        );


      this.items =
        Array.isArray(result)
          ? result
          : [];

    } catch (error) {

      console.error(
        'Failed to load templates:',
        error
      );

      this.items = [];

      this.loadError =
        'Could not load templates.';

    } finally {

      this.loading = false;

      this.cdr
        .detectChanges();
    }
  }


  create(): void {
    this.showCreateTypeDialog = true;
  }

  closeCreateTypeDialog(): void {
    this.showCreateTypeDialog = false;
  }

  async createWithType(pageType: 'single' | 'multi'): Promise<void> {
    try {
      this.loading = true;
      this.loadError = '';
      this.closeMenu();
      this.showCreateTypeDialog = false;
      this.cdr.detectChanges();

      const item = await this.storage.create();
      const emptyDesign = {
        counters: {},
        body: { rows: [], values: { backgroundColor: '#ffffff', contentWidth: '600px', fontFamily: { label: 'Arial', value: 'arial,helvetica,sans-serif' } } },
        schemaVersion: 21
      };
      const pages = pageType === 'multi' ? [
        { pageId: 'main-page', name: 'Main Page', icon: 'home', order: 0, design: this.createMultiPageDesign(), html: '', hidden: false, locked: false, isHome: true },
        { pageId: 'contact-page', name: 'Contact', icon: 'contact_phone', order: 1, design: this.createMultiPageDesign(), html: '', hidden: false, locked: false, isHome: false },
        { pageId: 'products-page', name: 'Products', icon: 'inventory_2', order: 2, design: this.createMultiPageDesign(), html: '', hidden: false, locked: false, isHome: false }
      ] : [];
      const saved = await this.storage.save({ ...item, pageType, pages, design: pageType === 'multi' ? pages[0].design : emptyDesign });
      await this.router.navigate(['/template', saved.id]);
    } catch (error) {
      console.error('Failed to create template:', error);
      this.loadError = 'Could not create the template.';
    } finally {
      this.loading = false;
      this.cdr.detectChanges();
    }
  }

  private createMultiPageDesign(): any {
    const base = { id: 'default-navbar', type: 'navbar', content: { variant: 'logo-menu' }, style: { background: '#FFFFFF', color: '#0F172A', padding: 18, radius: 0, borderWidth: 0, borderColor: '#E2E8F0' } };
    const navbar = {
      ...base,
      content: { variant: 'logo-menu', brand: 'BRAIN TECHNO', logo: '', logoMediaId: null, logoPosition: 'left', logoShape: 'rounded', logoRadius: 20, logoSize: 42, showBrand: true, links: 'Home, Contact, Products', menuItems: [
        { label: 'Home', url: '#main-page', icon: 'home', target: '_self', children: [] },
        { label: 'Contact', url: '#contact-page', icon: 'contact_phone', target: '_self', children: [] },
        { label: 'Products', url: '#products-page', icon: 'inventory_2', target: '_self', children: [] }
      ], cta: 'Get Started', ctaUrl: '#', showCta: false, showIcons: false, mobileMenu: true, mobileTrigger: 'menu', mobileLabel: 'Menu', menuAlign: 'right', menuGap: 18 },
      style: base.style
    };
    return { counters: {}, body: { rows: [navbar], values: { backgroundColor: '#ffffff', contentWidth: '600px', fontFamily: { label: 'Arial', value: 'arial,helvetica,sans-serif' } } }, schemaVersion: 21 };
  }


  async edit(
    item: TemplateDraft
  ): Promise<void> {

    this.closeMenu();

    await this.router.navigate([
      '/template',
      item.id
    ]);
  }


  async view(
    item: TemplateDraft
  ): Promise<void> {

    this.closeMenu();

    await this.router.navigate([
      '/template',
      item.id,
      'view'
    ]);
  }


  async duplicate(
    item: TemplateDraft
  ): Promise<void> {

    try {

      this.closeMenu();

      this.loading = true;
      this.loadError = '';

      this.cdr
        .detectChanges();


      const copy =
        await this.storage.create(
          `${item.name} Copy`
        );


      await this.storage.save({
        ...copy,

        description:
          item.description,

        pageType: item.pageType || 'single',
        pages: structuredClone(item.pages || []),

        design:
          structuredClone(
            item.design
          ),

        html:
          item.html
      });


      await this.refresh();

    } catch (error) {

      console.error(
        'Failed to duplicate template:',
        error
      );

      this.loadError =
        'Could not duplicate the template.';

    } finally {

      this.loading = false;

      this.cdr
        .detectChanges();
    }
  }


  requestDelete(
    item: TemplateDraft
  ): void {

    this.closeMenu();


    this.confirmDialogService
      .confirm({

        title:
          'Delete template?',

        subtitle:
          `Delete "${item.name}"? This action cannot be undone.`,

        type:
          'danger',

        icon:
          'delete',

        showCancel:
          true,

        successButtonName:
          'Delete template',

        cancelButtonName:
          'Cancel',

        success: () => {
          void this
            .deleteTemplate(
              item
            );
        },

        cancel: () => {
          this.closeMenu();
        }
      });
  }


  cancelDelete(): void {

    if (this.deleting) {
      return;
    }

    this.deleteTarget = null;
  }


  async confirmDelete():
    Promise<void> {

    const item =
      this.deleteTarget;

    if (
      !item ||
      this.deleting
    ) {
      return;
    }

    await this
      .deleteTemplate(item);
  }


  private async deleteTemplate(
    item: TemplateDraft
  ): Promise<void> {

    if (this.deleting) {
      return;
    }


    try {

      this.deleting = true;
      this.loadError = '';

      this.cdr
        .detectChanges();


      await this.storage.delete(
        item.id
      );


      this.deleteTarget = null;


      await this.refresh();

    } catch (error) {

      console.error(
        'Failed to delete template:',
        error
      );

      this.loadError =
        'Could not delete the template.';

    } finally {

      this.deleting = false;

      this.cdr
        .detectChanges();
    }
  }


  private truncate(
    value: string,
    limit: number
  ): string {

    const text =
      value.trim();

    if (
      text.length <=
      limit
    ) {
      return text;
    }


    return (
      text
        .slice(
          0,
          limit
        )
        .trimEnd() +
      '...'
    );
  }
}
