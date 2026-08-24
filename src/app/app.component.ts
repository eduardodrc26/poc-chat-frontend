import { Component, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common'; // <-- Necesario para el HTML
import { FormsModule } from '@angular/forms'; // <-- Soluciona lo del ngModel
import { Client } from '@stomp/stompjs';
import * as SockJS from 'sockjs-client';

@Component({
  selector: 'app-root',
  standalone: true, // <-- En Angular nuevo esto es por defecto
  imports: [CommonModule, FormsModule], // <-- Aquí inyectamos los módulos
  templateUrl: './app.component.html',
})
export class AppComponent implements OnDestroy {
  private stompClient!: Client;
  public mensajes: any[] = [];
  public remitente: string = '';
  public nuevoMensaje: string = '';
  public conectado: boolean = false;

  public expedienteId: string = 'EXP-001';

  conectar() {
    // EL TRUCO ESTÁ AQUÍ: Le ponemos (SockJS as any) para quitar el error rojo
    const socket = new (SockJS as any)('http://localhost:8083/ws-concilianet');

    this.stompClient = new Client({
      webSocketFactory: () => socket,
      debug: (str) => console.log(str),
      reconnectDelay: 5000,
    });

    this.stompClient.onConnect = (frame) => {
      this.conectado = true;

      this.stompClient.subscribe(`/sala/${this.expedienteId}`, (mensajeRecibido) => {
        if (mensajeRecibido.body) {
          this.mensajes.push(JSON.parse(mensajeRecibido.body));
        }
      });
    };

    this.stompClient.activate();
  }

  enviarMensaje() {
    if (this.nuevoMensaje && this.remitente && this.stompClient.connected) {
      const payload = {
        remitente: this.remitente,
        contenido: this.nuevoMensaje,
      };

      this.stompClient.publish({
        destination: `/app/chat/${this.expedienteId}`,
        body: JSON.stringify(payload),
      });

      this.nuevoMensaje = '';
    }
  }

  desconectar() {
    if (this.stompClient) {
      this.stompClient.deactivate();
    }
    this.conectado = false;
  }

  ngOnDestroy() {
    this.desconectar();
  }
}
