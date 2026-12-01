import { provideHttpClient } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideLemonHeroesAssets } from '@lemon/universe-ui';
import { AppComponent } from './app/app.component';

const heroesWebUrl =
  typeof window !== 'undefined' && window.location?.hostname
    ? `http://${window.location.hostname}:4250`
    : 'http://localhost:4250';

bootstrapApplication(AppComponent, {
  providers: [provideHttpClient(), provideLemonHeroesAssets(heroesWebUrl)],
}).catch((err) => console.error(err));
