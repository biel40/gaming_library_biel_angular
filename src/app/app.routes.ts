import { Routes } from "@angular/router";
import { DashboardComponent } from "./views/dashboard/dashboard.component";
import { GameDetailComponent } from "./views/game-detail/game-detail.component";
import { AddGameComponent } from "./views/add-game/add-game.component";
import { LoginComponent } from "./views/auth/login/login.component";
import { ProfileComponent } from "./views/profile/profile.component";
import { ResetPasswordComponent } from "./views/auth/reset-password/reset-password.component";
import { PlatinumTrophiesComponent } from "./views/platinum-trophies/platinum-trophies.component";
import { CurrentlyPlayingComponent } from "./views/currently-playing/currently-playing.component";
import { UserListComponent } from "./views/user-list/user-list.component";
import { UserLibraryComponent } from "./views/user-library/user-library.component";
import { authGuard } from "./guards/auth.guard";

export const routes: Routes = [
    { path: '', redirectTo: '/dashboard', pathMatch: 'full' },
    { path: 'login', component: LoginComponent }, // Login route reactivated
    { path: 'reset-password', component: ResetPasswordComponent }, // Reset password route
    { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
    { path: 'game/:id', component: GameDetailComponent, canActivate: [authGuard] },
    { path: 'add-game', component: AddGameComponent, canActivate: [authGuard] },
    { path: 'profile', component: ProfileComponent, canActivate: [authGuard] },
    { path: 'platinum-trophies', component: PlatinumTrophiesComponent, canActivate: [authGuard] },
    { path: 'currently-playing', component: CurrentlyPlayingComponent, canActivate: [authGuard] },
    {
        path: 'tier-lists',
        canActivate: [authGuard],
        loadComponent: () =>
            import('./views/tier-lists/tier-lists.component').then((m) => m.TierListsComponent),
    },
    {
        path: 'share/tier-list/:id',
        loadComponent: () =>
            import('./views/tier-lists/shared-tier-list.component').then((m) => m.SharedTierListComponent),
    },
    { path: 'users', component: UserListComponent, canActivate: [authGuard] },
    { path: 'user/:id', component: UserLibraryComponent, canActivate: [authGuard] },
    {
        path: 'zombies',
        canActivate: [authGuard],
        loadChildren: () =>
            import('./features/zombies/zombies.routes').then((m) => m.ZOMBIES_ROUTES),
    },
];
