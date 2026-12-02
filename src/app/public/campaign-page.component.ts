import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { Component, OnDestroy, OnInit } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { Subscription, firstValueFrom, skip } from 'rxjs';
import { API_BASE_URL } from '../core/api.config';
import { WebsiteApiService } from '../core/website-api.service';

interface PublicPage {
  id: string;
  name: string;
  slug: string;
  html: string;
  order?: number;
}

@Component({
  selector: 'bt-public-website',
  standalone: true,
  imports: [CommonModule],
  template: `
    <main class="public-site" *ngIf="!loading; else loadingView">
      <section class="public-site__error" *ngIf="error">{{ error }}</section>
      <ng-container *ngIf="!error">
        <header class="public-site__header" *ngIf="website?.mode === 'multiple' && sharedHeader?.enabled !== false" [ngStyle]="{'background': sharedHeader?.backgroundColor || '#ffffff', 'color': sharedHeader?.textColor || '#20232b'}">
          <a class="public-site__brand" href="/" *ngIf="sharedHeader?.logoUrl">
            <img [src]="sharedHeader.logoUrl" [style.max-height.px]="sharedHeader.logoHeight || 42" [alt]="sharedHeader?.businessName || website?.name">
          </a>
          <strong class="public-site__business" [style.font-size.px]="sharedHeader?.titleSize || 20">{{ sharedHeader?.businessName || website?.name }}</strong>
          <button class="public-site__hamburger" type="button" aria-label="Toggle navigation" [attr.aria-expanded]="mobileMenuOpen" (click)="mobileMenuOpen = !mobileMenuOpen"><span></span><span></span><span></span></button>
          <nav class="public-site__nav" [class.is-open]="mobileMenuOpen" [class.menu-pill]="sharedHeader?.menuStyle === 'pill'" [class.menu-underline]="sharedHeader?.menuStyle === 'underline'">
            <button type="button" *ngFor="let page of pages" [class.is-active]="page.slug === activePage?.slug" (click)="openPage(page); mobileMenuOpen = false">{{ page.name }}</button>
          </nav>
        </header>
        <section class="public-site__campaign-nav" *ngIf="campaign && !website">
          <strong>{{ campaign.name }}</strong>
        </section>
        <iframe class="public-site__frame" *ngIf="activePage?.html || campaign?.html"
          title="Published website content" sandbox="allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
          [attr.srcdoc]="activePage?.html || campaign?.html"></iframe>
        <section class="public-site__empty" *ngIf="!activePage?.html && !campaign?.html">This page has no published content.</section>
      </ng-container>
    </main>
    <ng-template #loadingView><main class="public-site__loading">Loading website…</main></ng-template>
  `,
  styles: [`
    :host{display:block;min-height:100vh;background:#fff;color:#20232b;font-family:Arial,Helvetica,sans-serif}
    .public-site{min-height:100vh;display:flex;flex-direction:column}
    .public-site__header{min-height:68px;padding:12px clamp(16px,4vw,56px);display:flex;align-items:center;gap:24px;border-bottom:1px solid #ececf0;background:#fff;flex-wrap:wrap;position:relative;z-index:5}
    .public-site__brand img{max-height:42px;max-width:150px;object-fit:contain}
    .public-site__business{font-size:18px;font-weight:700;margin-right:auto}
    .public-site__nav{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    .public-site__hamburger{display:none;border:1px solid #e5e7eb;background:#fff;border-radius:8px;padding:9px;cursor:pointer}
    .public-site__hamburger span{display:block;width:21px;height:2px;background:currentColor;margin:4px 0;border-radius:2px}
    .public-site__nav button{border:0;background:transparent;padding:10px 12px;border-radius:8px;color:inherit;cursor:pointer;font:inherit}
    .public-site__nav button:hover,.public-site__nav button.is-active{background:#fff0f3;color:#d93658}.public-site__nav.menu-pill button{border-radius:999px;padding-inline:16px}.public-site__nav.menu-underline button{border-radius:0;border-bottom:2px solid transparent}.public-site__nav.menu-underline button.is-active{background:transparent;border-bottom-color:currentColor;color:inherit}
    .public-site__frame{width:100%;min-height:calc(100vh - 140px);flex:1;border:0;background:#fff}
    .public-site__error,.public-site__empty,.public-site__loading{padding:48px 20px;text-align:center;color:#666}
    .public-site__error{color:#b42318}.public-site__campaign-nav{padding:16px 24px}
    @media(max-width:700px){.public-site__header{gap:10px;flex-wrap:wrap}.public-site__business{flex:1;margin:0}.public-site__hamburger{display:block;margin-left:auto}.public-site__nav{display:none;width:100%;flex-direction:column;align-items:stretch;padding-top:8px;border-top:1px solid #ececf0}.public-site__nav.is-open{display:flex}.public-site__nav button{text-align:left;width:100%}.public-site__frame{min-height:75vh}}
  `]
})
export class CampaignPageComponent implements OnInit, OnDestroy {
  loading = true;
  error = '';
  website: any = null;
  campaign: any = null;
  pages: PublicPage[] = [];
  activePage: PublicPage | null = null;
  mobileMenuOpen = false;
  get sharedHeader(): any { return this.website?.globalHeader || this.website?.navigation || { enabled: true }; }
  private querySubscription?: Subscription;
  private routeSubscription?: Subscription;

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private http: HttpClient,
    private websiteApi: WebsiteApiService
  ) {}

  async ngOnInit(): Promise<void> {
    const businessSlug = String(this.route.snapshot.paramMap.get('businessSlug') || '');
    const legacyPageSlug = String(this.route.snapshot.paramMap.get('pageSlug') || '');
    const websiteSlug = String(this.route.snapshot.paramMap.get('websiteSlug') || legacyPageSlug || '');
    try {
      this.website = await this.websiteApi.getPublicWebsite(websiteSlug);
      this.pages = Array.isArray(this.website?.pages)
        ? this.website.pages
            .filter((page: any) => !page.hidden)
            .sort((a: any, b: any) => Number(a.order || 0) - Number(b.order || 0))
        : [];
      const initialPageSlug = this.route.snapshot.queryParamMap.get('page');
      this.activePage = this.pages.find(page => page.slug === initialPageSlug) || this.pages.find(page => page.slug === 'main') || this.pages[0] || null;
      this.querySubscription = this.route.queryParamMap.pipe(skip(1)).subscribe(params => {
        const slug = params.get('page');
        this.activePage = this.pages.find(page => page.slug === slug) || this.pages.find(page => page.slug === 'main') || this.pages[0] || null;
      });
    } catch {
      // Preserve existing two-segment campaign URLs as a fallback.
      if (businessSlug && legacyPageSlug) {
        try {
          this.campaign = await firstValueFrom(this.http.get<any>(
            `${API_BASE_URL}/campaigns/public/${encodeURIComponent(businessSlug)}/${encodeURIComponent(legacyPageSlug)}`
          ));
        } catch { this.error = 'This website is unavailable or has not been published.'; }
      } else { this.error = 'This website is unavailable or has not been published.'; }
    } finally {
      this.loading = false;
    }
  }

  openPage(page: PublicPage): void {
    if (!page || page.slug === this.activePage?.slug) return;
    this.activePage = page;
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { page: page.slug },
      queryParamsHandling: 'merge'
    });
  }

  ngOnDestroy(): void {
    this.querySubscription?.unsubscribe();
    this.routeSubscription?.unsubscribe();
  }
}
