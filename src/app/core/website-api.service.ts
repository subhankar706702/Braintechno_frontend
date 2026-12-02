import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from './api.config';

export interface WebsitePagePayload {
  id: string;
  name: string;
  slug: string;
  html: string;
  design?: unknown;
  hidden: boolean;
  locked: boolean;
  order?: number;
}

export interface WebsitePayload {
  templateId: string;
  name: string;
  websiteSlug: string;
  mode: 'single' | 'multiple';
  pages: WebsitePagePayload[];
  globalHeader: { enabled: boolean; businessName: string; logoUrl: string };
  globalFooter: { enabled: boolean; text: string };
}

@Injectable({ providedIn: 'root' })
export class WebsiteApiService {
  private readonly endpoint = `${API_BASE_URL}/pages`;

  constructor(private http: HttpClient) {}

  getWebsite(templateId: string): Promise<any> {
    return firstValueFrom(this.http.get<any>(
      `${this.endpoint}/website/${encodeURIComponent(templateId)}`
    ));
  }

  saveWebsite(payload: WebsitePayload): Promise<any> {
    return firstValueFrom(this.http.put<any>(
      `${this.endpoint}/website/${encodeURIComponent(payload.templateId)}`,
      payload
    ));
  }

  publishWebsite(templateId: string): Promise<any> {
    return firstValueFrom(this.http.post<any>(
      `${this.endpoint}/website/${encodeURIComponent(templateId)}/publish`, {}
    ));
  }

  unpublishWebsite(templateId: string): Promise<any> {
    return firstValueFrom(this.http.post<any>(
      `${this.endpoint}/website/${encodeURIComponent(templateId)}/unpublish`, {}
    ));
  }

  getPublicWebsite(websiteSlug: string): Promise<any> {
    return firstValueFrom(this.http.get<any>(
      `${this.endpoint}/public/website/${encodeURIComponent(websiteSlug)}`
    ));
  }
}
